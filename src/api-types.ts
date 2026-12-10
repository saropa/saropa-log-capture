/**
 * Public API types for Saropa Capture.
 *
 * Consuming extensions access the API via:
 * ```typescript
 * const ext = vscode.extensions.getExtension<SaropaLogCaptureApi>('saropa.saropa-log-capture');
 * const api = ext?.isActive ? ext.exports : await ext?.activate();
 * ```
 *
 * SELF-CONTAINED ON PURPOSE: this file imports nothing but the `vscode` types, so a consuming
 * extension can copy it verbatim into its own source tree. Earlier versions re-exported the
 * integration types from internal modules, which dragged the whole internal config/session type
 * graph along with any copy. The internal integration types are kept structurally compatible
 * with the ones declared here (the compiler checks that when `api.ts` registers a provider).
 */

import type * as vscode from 'vscode';

/**
 * Snapshot of the extension's `saropaCapture.*` settings handed to integration providers.
 *
 * Typed as an open string-keyed record rather than the internal settings interface: the settings
 * surface is large and changes between releases, so naming every key here would make each new
 * setting a public-API change. Reading `context.config.someKey` still compiles (the value is
 * `unknown` and must be narrowed); for a stable contract read settings with
 * `vscode.workspace.getConfiguration('saropaCapture')`.
 */
export type SaropaCaptureConfigSnapshot = { readonly [key: string]: unknown };

/** Debug-session facts recorded when capture starts (the same data the log's context header shows). */
export interface SaropaSessionContext {
    readonly date: Date;
    readonly projectName: string;
    readonly debugAdapterType: string;
    readonly configurationName: string;
    readonly configuration: vscode.DebugConfiguration;
    readonly vscodeVersion: string;
    readonly extensionVersion: string;
    readonly os: string;
    readonly workspaceFolder: vscode.WorkspaceFolder;
    /** Git / machine details collected at start. Shape is informational, not a stable contract. */
    readonly devEnvironment?: unknown;
}

/** Context passed to integration providers at session start. */
export interface SaropaIntegrationContext {
    readonly sessionContext: SaropaSessionContext;
    readonly workspaceFolder: vscode.WorkspaceFolder;
    readonly config: SaropaCaptureConfigSnapshot;
    readonly outputChannel: vscode.OutputChannel;
    /** Saropa Capture's own extension context (SecretStorage access for built-in providers). */
    readonly extensionContext?: vscode.ExtensionContext;
}

/** Context passed to integration providers at session end. */
export interface SaropaIntegrationEndContext extends SaropaIntegrationContext {
    readonly logUri: vscode.Uri;
    readonly baseFileName: string;
    readonly sessionStartTime: number;
    readonly sessionEndTime: number;
    readonly logDirUri: vscode.Uri;
    /** Debug target process ID from the DAP `process` event, when the adapter sent one. */
    readonly debugProcessId?: number;
}

/** Header lines added to the log's context header. */
export interface SaropaHeaderContribution {
    readonly kind: 'header';
    readonly lines: readonly string[];
}

/** Payload stored under `integrations[key]` in the session metadata sidecar. */
export interface SaropaMetaContribution {
    readonly kind: 'meta';
    readonly key: string;
    readonly payload: unknown;
}

/** File written next to the log file (usually at session end). */
export interface SaropaSidecarContribution {
    readonly kind: 'sidecar';
    readonly filename: string;
    /** `Uint8Array` rather than Node's `Buffer` so this file compiles without `@types/node` (a `Buffer` is a `Uint8Array`). */
    readonly content: string | Uint8Array;
    readonly contentType?: 'utf8' | 'json';
}

/** Anything an integration provider can contribute. */
export type SaropaContribution =
    | SaropaHeaderContribution
    | SaropaMetaContribution
    | SaropaSidecarContribution;

/** Writer handed to {@link SaropaIntegrationProvider.onSessionStartStreaming} for pushing lines into the session. */
export interface SaropaStreamingWriter {
    writeLine(text: string, category: string, timestamp?: Date): void;
}

/** Data for a single log line emitted during capture. */
export interface SaropaLineEvent {
    readonly text: string;
    readonly isMarker: boolean;
    readonly lineCount: number;
    readonly category: string;
    readonly timestamp: Date;
    readonly sourcePath?: string;
    readonly sourceLine?: number;
    readonly watchHits?: readonly string[];
}

/** Data for a file split event. */
export interface SaropaSplitEvent {
    readonly newUri: vscode.Uri;
    readonly partNumber: number;
    readonly totalParts: number;
}

/** Session lifecycle event payload. */
export interface SaropaSessionEvent {
    readonly debugSessionId: string;
    readonly debugAdapterType: string;
    readonly projectName: string;
    readonly fileUri?: vscode.Uri;
}

/**
 * Read-only session info exposed to API consumers. Describes the SAME capture session that
 * {@link SaropaLogCaptureApi.writeLine} would write to for the same `sessionId` argument.
 */
export interface SaropaSessionInfo {
    readonly isActive: boolean;
    readonly isPaused: boolean;
    readonly lineCount: number;
    readonly fileUri?: vscode.Uri;
    readonly debugAdapterType?: string;
    readonly projectName?: string;
    /**
     * Id of the VS Code debug session that owns this capture session (apiVersion >= 3). Pass it
     * as `sessionId` to pin later writes to this session even after the user focuses another one.
     */
    readonly debugSessionId?: string;
}

/**
 * Integration provider contract for contributing data to log sessions.
 *
 * Every hook is isolated: a provider that throws (synchronously or by rejecting) is logged to the
 * "Saropa Capture" output channel and skipped; it never stops capture start or finalization.
 */
export interface SaropaIntegrationProvider {
    readonly id: string;
    /**
     * Gate for every hook below. May be async: an async answer is awaited before
     * `onSessionStartSync` header lines are taken (they are then appended to the header shortly
     * after the session starts instead of being part of the initial header block).
     */
    isEnabled(context: SaropaIntegrationContext): boolean | Promise<boolean>;
    onSessionStartSync?(context: SaropaIntegrationContext): SaropaContribution[] | undefined;
    onSessionStartAsync?(context: SaropaIntegrationContext): Promise<SaropaContribution[] | undefined>;
    /**
     * Begin streaming lines into the new session (e.g. a long-running child process). Called after
     * the log file is open. Stop streaming in `onSessionEnd`.
     */
    onSessionStartStreaming?(context: SaropaIntegrationContext, writer: SaropaStreamingWriter): void;
    /** Receives the debug target's system process id when the debug adapter reports one. */
    onProcessId?(processId: number): void;
    onSessionEnd?(context: SaropaIntegrationEndContext): Promise<SaropaContribution[] | undefined>;
}

/**
 * What happened to a line passed to {@link SaropaLogCaptureApi.writeLine} (apiVersion >= 3).
 *
 * - `written` — accepted into the log (queued for the file and the live viewer).
 * - `queued` — no capture session existed, so a standalone capture session is being opened for
 *   API output (no debug session needed); the line is held in order and written the moment it
 *   opens. Exclusions, flood and spam rules apply at that point.
 * - `noSession` — nowhere to write: the given `sessionId` is unknown or stopped, or no workspace
 *   folder is open (the reports folder lives in the workspace).
 * - `disabled` — capture is switched off (`saropaCapture.enabled` is false).
 * - `paused` — the session is paused; nothing is recorded while paused.
 * - `excluded` — an exclusion pattern (`saropaCapture.exclusions`) matched the line.
 * - `floodSuppressed` — identical-line flood protection dropped it (a summary line is written later).
 * - `spamSuppressed` — a configured spam pattern absorbed it into a burst summary.
 *
 * For text containing newlines (written as several lines), the outcome is `written` when at least
 * one of those lines was written, otherwise the outcome of the first line. The returned value is a
 * plain string: handle unknown values gracefully, later versions may add outcomes.
 */
export type SaropaWriteLineOutcome =
    | 'written'
    | 'queued'
    | 'noSession'
    | 'disabled'
    | 'paused'
    | 'excluded'
    | 'floodSuppressed'
    | 'spamSuppressed';

/** Options for {@link SaropaLogCaptureApi.writeLine}. */
export interface WriteLineOptions {
    /**
     * DAP-style category for the line.
     *
     * Standard categories: `'stdout'`, `'stderr'`, `'console'`.
     * Extensions may use custom categories (e.g. `'drift-perf'`).
     * Custom categories appear in the category filter dropdown.
     *
     * @default 'console'
     */
    readonly category?: string;

    /**
     * Override the timestamp for this line.
     *
     * Useful when the event occurred earlier than the write call
     * (e.g. the query finished 200ms ago but was batched).
     *
     * @default new Date()
     */
    readonly timestamp?: Date;

    /**
     * Debug session id to write to (apiVersion >= 3), e.g. {@link SaropaSessionInfo.debugSessionId}
     * or `vscode.debug.activeDebugSession.id` captured earlier. When omitted, the line goes to the
     * focused debug session's capture, or, if that session is not captured, to the most recently
     * started capture session.
     */
    readonly sessionId?: string;

    /**
     * Source file this line came from (apiVersion >= 3). With {@link sourceLine} it renders as a
     * clickable link in the live viewer and is written as `[path:line:col]` to the file when
     * `saropaCapture.includeSourceLocation` is on. Absolute paths resolve most reliably.
     */
    readonly sourcePath?: string;

    /** 1-based line in {@link sourcePath}. */
    readonly sourceLine?: number;

    /** 1-based column in {@link sourcePath}. */
    readonly sourceColumn?: number;
}

/** One failure-only item for a sibling's Trouble section (errored session, high-impact signal). */
export interface SaropaDailyTroubleItem {
    /** Short one-line label, e.g. the signal's label or a session name. */
    readonly label: string;
    /** Optional supporting detail (excerpt, count, category). */
    readonly detail?: string;
    /** Deep-link command id to jump into Saropa Capture, e.g. 'saropaCapture.openSignal'. */
    readonly command?: string;
    /** Argument object passed to {@link command} (shape is command-specific). */
    readonly args?: unknown;
}

/**
 * New/resolved signals in a marker-bounded window, returned by
 * {@link SaropaLogCaptureApi.getSignalDelta}. Reuses the existing trouble-item shape from
 * {@link SaropaDailySummary} so a caller already rendering one kind of item can render both.
 *
 * Covers error, warning, and perf signals only — the kinds derivable directly from log text.
 * SQL/network/memory/ANR-risk/Drift-Advisor signals are computed once at session finalization
 * and have no live equivalent to re-run mid-session, so they never appear here.
 *
 * `command`/`args` on each item deep-link into Saropa Capture's Signal panel on the same
 * `openSignal` contract {@link SaropaDailySummary} uses. Note that the panel's rows are built
 * from finalized session metadata, so a signal first seen inside a still-running session may not
 * have a row to land on until that session ends.
 */
export interface SaropaSignalDelta {
    /**
     * Signals in the marker window that had not appeared earlier in the session — "did this run
     * introduce something new?". Compared against as much log before the marker as the read
     * ceiling allows.
     */
    readonly newSignals: readonly SaropaDailyTroubleItem[];
    /**
     * Signals that were occurring immediately before the marker and did not occur inside the
     * window — "did this run stop something that was happening?".
     *
     * The comparison is against an equal-length run of log ending at the marker, not against the
     * whole session, so both sides carry the same amount of evidence. A window with no output in
     * it resolves nothing: absence of logging is not absence of a signal.
     */
    readonly resolvedSignals: readonly SaropaDailyTroubleItem[];
}

/**
 * Aggregated one-day rollup returned by {@link SaropaLogCaptureApi.getDailySummary}.
 *
 * A thin read-only projection of what one calendar day of the reports store already
 * holds — sessions, severity counts, and cross-session signals. This is the data-out
 * half of the suite cross-tool contract (the deep-link command ids in commands-suite.ts
 * are the jump-in half); treat the shape with the same breaking-change discipline.
 */
export interface SaropaDailySummary {
    /** Fixed tool discriminator so a caller merging several tools' summaries can tell them apart. */
    readonly tool: 'saropa-capture';
    /** Echo of the requested day (YYYY-MM-DD). */
    readonly date: string;
    /** One plain-language sentence for the caller's executive summary. */
    readonly headline: string;
    /** Named counts, e.g. { sessions, errors, warnings, signals }. */
    readonly counts: Record<string, number>;
    /** Failure-only items for the caller's Trouble section. */
    readonly trouble: readonly SaropaDailyTroubleItem[];
    /** No-arg command id that opens Saropa Capture ("Open in Saropa Capture"). */
    readonly openCommand?: string;
}

/** Public API returned by activate(). */
export interface SaropaLogCaptureApi {
    /**
     * Suite API contract version. Bumped only on a breaking change to the exported
     * shape so a sibling can feature-detect (`if (api.apiVersion >= 1) …`).
     *
     * `2` adds {@link getSignalDelta} and widens {@link insertMarker}'s return type. Both are
     * source-compatible for code that CALLS this API, but not for code that IMPLEMENTS it (a test
     * double returning `void` from `insertMarker` no longer satisfies the interface), and a
     * sibling built against v2 types will find `getSignalDelta` missing at runtime on a v1 host —
     * so guard those two members with `api.apiVersion >= 2` rather than assuming them.
     *
     * `3` is additive only: {@link writeLine} returns a {@link SaropaWriteLineOutcome} and accepts
     * `sessionId` / source-location options, {@link writeLines} is new, {@link insertMarker} and
     * {@link getSessionInfo} accept an optional `sessionId`, and {@link SaropaSessionInfo} gains
     * `debugSessionId`. Code written for v2 keeps working; guard the new members with
     * `api.apiVersion >= 3`.
     */
    readonly apiVersion: 3;

    /** Fires for every line written to the log during capture. */
    readonly onDidWriteLine: vscode.Event<SaropaLineEvent>;

    /** Fires when the log file splits into a new part. */
    readonly onDidSplitFile: vscode.Event<SaropaSplitEvent>;

    /**
     * Fires once when a debug session's capture actually starts (a new log file was opened for
     * it), with that session's own `fileUri`. Not fired for debug sessions that capture skips
     * (capture disabled) or that share another session's log (e.g. a Dart VM child of a Flutter
     * launch).
     */
    readonly onDidStartSession: vscode.Event<SaropaSessionEvent>;

    /**
     * Fires once when a capture session that fired {@link onDidStartSession} stops, BEFORE the
     * file is finalized, with that session's own `fileUri`.
     */
    readonly onDidEndSession: vscode.Event<SaropaSessionEvent>;

    /**
     * Get info for the capture session {@link writeLine} would write to with the same `sessionId`
     * (or undefined if there is none). `sessionId` requires apiVersion >= 3.
     */
    getSessionInfo(sessionId?: string): SaropaSessionInfo | undefined;

    /**
     * Write a line into the active capture session's log.
     *
     * The line is timestamped, written to the log file, and pushed to the
     * live viewer exactly like a DAP output line. It participates in
     * exclusion rules, flood protection, watch patterns, and all viewer
     * features (search, filtering, export, session replay).
     *
     * No-op if no capture session is active (returns `'noSession'`).
     *
     * Session choice: `options.sessionId` when given; otherwise the focused debug session's
     * capture; otherwise the most recently started capture session.
     *
     * Newlines are normalized: each `\n` becomes a separate line in the
     * log. Empty strings produce a blank line.
     *
     * @param text - The line text.
     * @param options - Optional metadata for the line.
     * @returns What happened to the line (apiVersion >= 3; v2 hosts return `undefined`).
     */
    writeLine(text: string, options?: WriteLineOptions): SaropaWriteLineOutcome;

    /**
     * Write several lines with the same options, resolving the target session once
     * (apiVersion >= 3). Cheaper than calling {@link writeLine} in a loop for batches.
     *
     * @returns One outcome per entry of `lines`, in order.
     */
    writeLines(lines: readonly string[], options?: WriteLineOptions): SaropaWriteLineOutcome[];

    /**
     * Insert a visual marker into the session's log, AND return an opaque id usable with
     * {@link getSignalDelta} to correlate what happened after this point. `undefined` if no
     * session is available (same no-op behavior as before this returned anything) — non-breaking
     * for existing callers that ignore the return value. Session choice follows
     * {@link writeLine}; `sessionId` requires apiVersion >= 3.
     */
    insertMarker(text?: string, sessionId?: string): string | undefined;

    /**
     * Register an integration provider. Returns a Disposable to unregister.
     *
     * A provider whose `id` is already registered is ignored (a warning is written to the
     * "Saropa Capture" output channel) and the returned Disposable is a no-op, so disposing
     * it never removes the provider that registered the id first.
     */
    registerIntegrationProvider(provider: SaropaIntegrationProvider): vscode.Disposable;

    /**
     * Aggregate one calendar day of the reports store into a compact summary for a
     * sibling suite tool's daily report. Built lazily from disk (never at activation) and
     * cached per date until something under a reports folder changes. Covers every workspace
     * folder's reports folder. Returns `undefined` for a malformed date or a day with no
     * sessions so the caller can omit the section rather than render an empty one.
     *
     * @param date - The day to summarize, `YYYY-MM-DD` (interpreted in local time,
     *   matching how session log filenames are stamped).
     */
    getDailySummary(date: string): Promise<SaropaDailySummary | undefined>;

    /**
     * Signals that newly appeared, or stopped recurring, in the window between two markers (or
     * between one marker and "now" when `untilMarkerId` is omitted). Scoped to error, warning,
     * and perf signals (see {@link SaropaSignalDelta}). Requires `apiVersion >= 2`.
     *
     * Returns `undefined` if either id is unknown — e.g. from a previous extension host session,
     * since a marker id is only valid within the VS Code window that created it — if a marker's
     * write never reached the log, or if the two ids come from different capture sessions, whose
     * file positions are not comparable.
     *
     * @param sinceMarkerId - Id returned by a prior {@link insertMarker} call.
     * @param untilMarkerId - Id from a later {@link insertMarker} call on the SAME session; omit
     *   to use "now".
     */
    getSignalDelta(sinceMarkerId: string, untilMarkerId?: string): Promise<SaropaSignalDelta | undefined>;
}
