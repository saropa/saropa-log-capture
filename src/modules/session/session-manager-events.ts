/**
 * DAP event processing logic extracted from SessionManagerImpl.
 * Handles output events (filtering, flood suppression, log append)
 * and verbose DAP protocol message recording.
 */

import { LogSession } from '../capture/log-session';
import { SourceLocation } from '../capture/log-session-helpers';
import { SaropaLogCaptureConfig } from '../config/config';
import { DapOutputBody } from '../capture/tracker';
import { FloodGuard } from '../capture/flood-guard';
import { SpamSuppressor, SpamFlush } from '../capture/spam-suppressor';
import { ExclusionRule, testExclusion, findExclusionMatch } from '../features/exclusion-matcher';
import { DapMessage, DapDirection, formatDapMessage } from '../capture/dap-formatter';
import { LineData, EarlyOutputBuffer } from './session-event-bus';
import type { SaropaWriteLineOutcome } from '../../api-types';

/** Read-only dependencies for output event processing. */
export interface OutputEventDeps {
    readonly sessions: ReadonlyMap<string, LogSession>;
    readonly earlyBuffer: EarlyOutputBuffer;
    readonly config: SaropaLogCaptureConfig;
    readonly exclusionRules: readonly ExclusionRule[];
    readonly floodGuard: FloodGuard;
    readonly spamSuppressor: SpamSuppressor;
    /** Output channel for diagnostics (e.g. categories dropped by the captureAll whitelist). */
    readonly outputChannel?: { appendLine(message: string): void };
    /** Per-session memo of categories already reported as dropped, to log each at most once. */
    readonly droppedCategoriesLogged?: Set<string>;
    /** Per-session memo of exclusion patterns already reported, to log each at most once. */
    readonly excludedRulesLogged?: Set<string>;
}

/** Mutable counters updated during output processing. */
export interface OutputEventCounters {
    categoryCounts: Record<string, number>;
    floodSuppressedTotal: number;
}

/** Mutable output target: counters and broadcast callback. */
export interface OutputEventTarget {
    counters: OutputEventCounters;
    broadcastLine: (data: Omit<LineData, 'watchHits'>) => void;
}

/** One captured line on its way to the log, plus the viewer metadata that travels with it. */
interface BroadcastableLine {
    readonly text: string;
    readonly category: string;
    readonly timestamp: Date;
    readonly sourceLocation?: SourceLocation;
    readonly sourcePath?: string;
    readonly sourceLine?: number;
    readonly sourceColumn?: number;
    /**
     * True only for API lines whose caller supplied a path + line. DAP lines carry
     * `sourcePath` too (e.g. every Node console.log), but they keep their existing rendering; the
     * explicit link is what an API caller asked for by passing a location.
     */
    readonly linkSource?: boolean;
}

/**
 * Append one line and broadcast it once it has actually reached the file.
 *
 * The broadcast rides `appendLine`'s write-time callback rather than following the call, because
 * `appendLine` only enqueues. Reading `session.physicalLineCount`/`fileUri` on the next statement
 * reports where the file stood before the queue backlog drained — so `LineData.physicalLineCount`,
 * documented as "this line's true physical line number", pointed earlier than the line really was
 * by the whole queue depth, and named the pre-split part for a line the queue then rotated. The
 * consumers of that field (the error snackbar's "Open Log", screenshot capture's flow-map
 * position) are exactly the "jump to this line" features that field exists to keep honest.
 *
 * Broadcasting here also means a line is announced only if it was written: a queued line dropped
 * because the stream died, the session was cleared, or capture was paused before the queue reached
 * it no longer shows up in the viewer as a line the saved file does not contain (bug_011's
 * viewer/file agreement, now covering the queue as well as the pause flag).
 */
function broadcastOnWrite(session: LogSession, target: OutputEventTarget, line: BroadcastableLine): void {
    session.appendLine(line.text, line.category, line.timestamp, {
        sourceLocation: line.sourceLocation,
        // `before + 1`, not `position.after`: a single DAP output event can carry an embedded
        // newline (a stack trace arrives as one event, and this path — unlike the API write path
        // — does not split them), so the block occupies several physical lines. `after` would
        // anchor "Open Log" and the flow-map position to the last frame of a trace rather than to
        // where the error starts. For a single-line block the two are identical.
        onWritten: (position) => target.broadcastLine({
            text: line.text, isMarker: false, lineCount: session.lineCount,
            physicalLineCount: position.before + 1,
            category: line.category, timestamp: line.timestamp,
            logFileUri: session.fileUri.fsPath,
            sourcePath: line.sourcePath, sourceLine: line.sourceLine,
            // An explicit column marks a caller-supplied location; carried so the viewer's link
            // can land on the exact column, not just the line.
            ...(line.sourceColumn !== undefined ? { sourceColumn: line.sourceColumn } : {}),
            ...(line.linkSource ? { linkSource: true } : {}),
        }),
    });
}

/** Process a DAP output event — buffer, filter, append to log, and broadcast. */
export function processOutputEvent(
    deps: OutputEventDeps,
    target: OutputEventTarget,
    sessionId: string,
    body: DapOutputBody,
): void {
    // Kill switch: when capture is disabled, do NO per-event work — not even buffering an
    // unknown-session event. This gate must sit ABOVE the earlyBuffer.add branch so a flipped-off
    // switch truly means zero string processing per DAP event (the switch's zero-overhead contract),
    // rather than "receive, trim, and buffer up to 500 events, then drop them".
    if (!deps.config.enabled) { return; }
    const session = deps.sessions.get(sessionId);
    // Buffer events arriving before async session init completes (DAP can fire before startSession returns).
    if (!session) { deps.earlyBuffer.add(sessionId, body); return; }

    const category = body.category ?? 'console';
    const text = body.output.replace(/[\r\n]+$/, '');
    if (text.length === 0) { return; }

    // bug_011: check the pause flag ONCE here, before the file-write and broadcast paths
    // diverge below (the FLOOD SUPPRESSED summary, the spam summary, and the main captured
    // line each pair a `session.appendLine` with a `target.broadcastLine`). `LogSession
    // .appendLine` already no-ops while paused, but `broadcastLine` did not — so the viewer
    // kept showing paused-out lines that never reached the saved file, desyncing bookmarks
    // and exports (which reference file line numbers) from what the viewer displayed.
    // Returning here suppresses BOTH paths together so they can never disagree.
    if (session.state !== 'recording') {
        traceOutcome(deps, category, 'dropped (capture paused)', text);
        return;
    }

    if (!deps.config.captureAll && !deps.config.categories.includes(category)) {
        // Plan 102 Step 3: a missing Debug Console line is most often dropped here —
        // captureAll is off and the line's DAP category is not in the whitelist, so it
        // vanishes with no trace. Surface each unrecognized category once to the output
        // channel (memoized to avoid flooding) so users can diagnose the filtering gap
        // instead of assuming capture is broken.
        reportDroppedCategory(deps, category);
        traceOutcome(deps, category, 'dropped (category not in capture list)', text);
        return;
    }
    const excludedBy = findExclusionMatch(text, deps.exclusionRules);
    if (excludedBy) {
        // Plan 102 (captureAll: true path): once a line clears the category gate, exclusion is
        // the only in-extension drop that stays silent — flood drops surface a FLOOD SUPPRESSED
        // summary, but an exclusion match leaves no trace. A user chasing a "missing Debug Console
        // line" with captureAll ON sees nothing here, so report each matching pattern once
        // (memoized) naming the rule that hid the line.
        reportExcludedLine(deps, excludedBy.source);
        traceOutcome(deps, category, `dropped (exclusion "${excludedBy.source}")`, text);
        return;
    }

    const floodResult = deps.floodGuard.check(text);
    if (!floodResult.allow) {
        traceOutcome(deps, category, 'flood-suppressed', text);
        return;
    }
    const now = new Date();

    if (floodResult.suppressedCount) {
        target.counters.floodSuppressedTotal += floodResult.suppressedCount;
        const summary = `[FLOOD SUPPRESSED: ${floodResult.suppressedCount} identical messages]`;
        broadcastOnWrite(session, target, { text: summary, category: 'system', timestamp: now });
    }

    const spamResult = deps.spamSuppressor.check(text, now);
    if (spamResult.flush) {
        writeSpamSummary(session, target, spamResult.flush);
    }
    if (!spamResult.allow) {
        traceOutcome(deps, category, 'spam-suppressed', text);
        return;
    }

    const sourceLocation: SourceLocation | undefined =
        body.source?.path ? { path: body.source.path, line: body.line, column: body.column } : undefined;
    target.counters.categoryCounts[category] = (target.counters.categoryCounts[category] ?? 0) + 1;
    broadcastOnWrite(session, target, {
        text, category, timestamp: now, sourceLocation,
        sourcePath: body.source?.path, sourceLine: body.line,
    });
    traceOutcome(deps, category, 'captured', text);
}

/**
 * Log a DAP category that was dropped by the captureAll whitelist, at most once per
 * category. The first time a category is filtered out, users get an actionable hint in
 * the Saropa Capture output channel naming the category and how to capture it.
 */
function reportDroppedCategory(deps: OutputEventDeps, category: string): void {
    const logged = deps.droppedCategoriesLogged;
    if (!logged || logged.has(category)) { return; }
    logged.add(category);
    deps.outputChannel?.appendLine(
        `[capture] Dropped DAP output category "${category}" — captureAll is off and this ` +
        `category is not in saropaCapture.categories, so its lines are not captured. ` +
        `Enable saropaCapture.captureAll, or add "${category}" to saropaCapture.categories.`,
    );
}

/**
 * Log that an exclusion pattern hid a Debug Console line, at most once per pattern.
 * This is the captureAll-on counterpart to {@link reportDroppedCategory}: exclusion is the
 * only silent in-extension drop when every category is captured, so naming the matching
 * pattern (once) makes a "missing line" diagnosable instead of looking like broken capture.
 */
function reportExcludedLine(deps: OutputEventDeps, pattern: string): void {
    const logged = deps.excludedRulesLogged;
    if (!logged || logged.has(pattern)) { return; }
    logged.add(pattern);
    deps.outputChannel?.appendLine(
        `[capture] Hid a Debug Console line matching exclusion pattern "${pattern}" ` +
        `(saropaCapture.exclusions). Remove or adjust the pattern to capture these lines.`,
    );
}

/** Write a spam-burst summary line to the log and broadcast it to the viewer. */
function writeSpamSummary(
    session: LogSession,
    target: OutputEventTarget,
    flush: SpamFlush,
): void {
    broadcastOnWrite(session, target, { text: flush.summary, category: 'system', timestamp: flush.timestamp });
}

/** Max characters of line text shown in a diagnostic trace — keep the output channel readable. */
const diagnosticSnippetMax = 80;

/**
 * Trace one DAP output event's fate to the output channel when `diagnosticCapture` is on.
 *
 * This is the decisive signal for "a line is in the Debug Console but missing from the log":
 * every event the extension RECEIVES via DAP is logged here with what happened to it
 * (captured / dropped-category / excluded / flood-suppressed). So if a Debug Console line
 * appears in this trace, the extension got it and the disposition explains the outcome; if a
 * Debug Console line never appears here, it was never delivered to the extension over DAP and
 * cannot be captured — that is a VS Code boundary, not a filtering bug. Off by default; this is
 * an opt-in debug switch, so per-line verbosity is acceptable.
 */
function traceOutcome(deps: OutputEventDeps, category: string, disposition: string, text: string): void {
    if (!deps.config.diagnosticCapture) { return; }
    const snippet = text.length > diagnosticSnippetMax ? `${text.slice(0, diagnosticSnippetMax)}…` : text;
    deps.outputChannel?.appendLine(
        `Capture diagnostic: DAP output category="${category}" -> ${disposition} | "${snippet}"`,
    );
}

/** Dependencies for API writeLine processing (subset of OutputEventDeps). */
export interface WriteLineDeps {
    /** `diagnosticCapture` is optional so existing callers/tests that only gate on `enabled` still compile. */
    readonly config: Pick<SaropaLogCaptureConfig, 'enabled'> & Partial<Pick<SaropaLogCaptureConfig, 'diagnosticCapture'>>;
    readonly exclusionRules: readonly ExclusionRule[];
    readonly floodGuard: FloodGuard;
    readonly spamSuppressor: SpamSuppressor;
    /** Where the per-line outcome trace goes when `diagnosticCapture` is on. */
    readonly outputChannel?: { appendLine(message: string): void };
}

/** Input data for a single API-written line. */
export interface WriteLineInput {
    readonly session: LogSession;
    readonly text: string;
    readonly category: string;
    readonly timestamp: Date;
    /**
     * Where the caller says the line came from. Rides the same `sourceLocation` the DAP path
     * uses (so `includeSourceLocation` prefixes the file line) and the `sourcePath`/`sourceLine`
     * broadcast fields (so the viewer can link it). API lines previously dropped it entirely.
     */
    readonly sourceLocation?: SourceLocation;
}

/**
 * Process an API-written line — filter, append to log, and broadcast.
 *
 * Unlike {@link processOutputEvent}, this skips the category whitelist
 * (API callers explicitly choose to write) and splits multi-line text.
 *
 * Returns what happened so the public `writeLine` can tell its caller instead of failing silently:
 * `written` when at least one physical line was accepted, otherwise the first line's drop reason.
 */
export function processApiWriteLine(
    deps: WriteLineDeps,
    target: OutputEventTarget,
    input: WriteLineInput,
): SaropaWriteLineOutcome {
    if (!deps.config.enabled) {
        traceApiOutcome(deps, input, 'disabled');
        return 'disabled';
    }
    const normalized = input.text.replace(/[\r\n]+$/, '');
    const lines = normalized.includes('\n') ? normalized.split(/\r?\n/) : [normalized];
    let first: SaropaWriteLineOutcome | undefined;
    let anyWritten = false;
    for (const line of lines) {
        const outcome = writeOneLine(deps, target, { ...input, text: line });
        traceApiOutcome(deps, { ...input, text: line }, outcome);
        first ??= outcome;
        if (outcome === 'written') { anyWritten = true; }
    }
    return anyWritten ? 'written' : (first ?? 'written');
}

/** Write a single line through the exclusion/flood/append/broadcast pipeline, reporting its fate. */
function writeOneLine(
    deps: WriteLineDeps,
    target: OutputEventTarget,
    input: WriteLineInput,
): SaropaWriteLineOutcome {
    const { session, text, category, timestamp } = input;
    // bug_011: same single-entry-point pause check as processOutputEvent — the API write-line
    // path pairs session.appendLine with target.broadcastLine too (directly, and via the flood
    // / spam summaries below), so it needs the identical guard to avoid showing paused lines
    // in the viewer that are absent from the saved file. A stopped session is reported as
    // `noSession`: it can never accept the line, which is what that outcome means to callers.
    if (session.state !== 'recording') { return session.state === 'paused' ? 'paused' : 'noSession'; }
    if (text.length > 0) {
        const dropped = applyLineGuards(deps, target, input);
        if (dropped) { return dropped; }
    }
    target.counters.categoryCounts[category] = (target.counters.categoryCounts[category] ?? 0) + 1;
    const loc = input.sourceLocation;
    broadcastOnWrite(session, target, {
        text, category, timestamp, sourceLocation: loc,
        sourcePath: loc?.path, sourceLine: loc?.line, sourceColumn: loc?.column,
        linkSource: !!(loc?.path && loc.line),
    });
    return 'written';
}

/**
 * Exclusion, flood and spam gates for one non-empty API line. Returns the drop outcome, or
 * `undefined` when the line may be written. Flood/spam summaries are still written here because
 * they describe EARLIER lines and must land even when the current line is dropped.
 */
function applyLineGuards(
    deps: WriteLineDeps,
    target: OutputEventTarget,
    input: WriteLineInput,
): SaropaWriteLineOutcome | undefined {
    const { session, text, timestamp } = input;
    if (testExclusion(text, deps.exclusionRules)) { return 'excluded'; }
    const floodResult = deps.floodGuard.check(text);
    if (!floodResult.allow) { return 'floodSuppressed'; }
    if (floodResult.suppressedCount) {
        target.counters.floodSuppressedTotal += floodResult.suppressedCount;
        const summary = `[FLOOD SUPPRESSED: ${floodResult.suppressedCount} identical messages]`;
        broadcastOnWrite(session, target, { text: summary, category: 'system', timestamp });
    }
    const spamResult = deps.spamSuppressor.check(text, timestamp);
    if (spamResult.flush) {
        writeSpamSummary(session, target, spamResult.flush);
    }
    return spamResult.allow ? undefined : 'spamSuppressed';
}

/**
 * API counterpart of {@link traceOutcome}: with `diagnosticCapture` on, log each API line's fate
 * so "my writeLine call shows nothing" is diagnosable from the output channel alone.
 */
function traceApiOutcome(deps: WriteLineDeps, input: Pick<WriteLineInput, 'text' | 'category'>, outcome: SaropaWriteLineOutcome): void {
    if (!deps.config.diagnosticCapture) { return; }
    const text = input.text;
    const snippet = text.length > diagnosticSnippetMax ? `${text.slice(0, diagnosticSnippetMax)}…` : text;
    deps.outputChannel?.appendLine(
        `Capture diagnostic: API writeLine category="${input.category}" -> ${outcome} | "${snippet}"`,
    );
}

/** Process a verbose DAP protocol message — record it in the log file. */
export function processDapMessage(
    deps: Pick<OutputEventDeps, 'config' | 'sessions'>,
    sessionId: string,
    msg: unknown,
    direction: DapDirection,
): void {
    if (!deps.config.verboseDap) { return; }
    const session = deps.sessions.get(sessionId);
    if (!session) { return; }

    session.appendDapLine(formatDapMessage(msg as DapMessage, direction, new Date()));
}
