/**
 * Runtime implementation of the public extension API.
 *
 * Bridges internal SessionManager listeners and IntegrationRegistry to the
 * standard vscode.Event pattern. Created once during activation; disposed
 * during deactivation.
 */

import * as vscode from 'vscode';
import type { SessionManagerImpl } from './modules/session/session-manager';
import type { LineData } from './modules/session/session-event-bus';
import type { LogSession } from './modules/capture/log-session';
import type { ApiLineOptions } from './modules/session/session-manager-api';
import type {
    SaropaLogCaptureApi,
    SaropaLineEvent,
    SaropaSplitEvent,
    SaropaSessionEvent,
    SaropaSessionInfo,
    SaropaIntegrationProvider,
    SaropaWriteLineOutcome,
    WriteLineOptions,
} from './api-types';
import { getDefaultIntegrationRegistry } from './modules/integrations';
import { DailySummaryCache } from './api-daily-summary';
import { getSignalDelta } from './api-signal-delta';
import { StandaloneCapture, setStandaloneCapture } from './api-standalone';
import { createCountedEvent } from './api-counted-event';

/** Result of createApi — the public API object plus lifecycle helpers. */
export interface ApiHandle {
    readonly api: SaropaLogCaptureApi;
    /** Standalone (no debug session) capture; the debug lifecycle wires its host. */
    readonly standalone: StandaloneCapture;
    readonly dispose: () => void;
}

/** Create the public API object, wiring it to the given SessionManager. */
export function createApi(sessionManager: SessionManagerImpl): ApiHandle {
    const lineEvent = createCountedEvent<SaropaLineEvent>();
    const splitEmitter = new vscode.EventEmitter<SaropaSplitEvent>();
    const startEmitter = new vscode.EventEmitter<SaropaSessionEvent>();
    const endEmitter = new vscode.EventEmitter<SaropaSessionEvent>();
    const standalone = new StandaloneCapture(sessionManager);
    setStandaloneCapture(standalone);
    const dailySummary = new DailySummaryCache();

    const lineListener = (data: LineData): void => {
        // Building the event object per line costs an allocation on the capture hot path; skip it
        // entirely when no extension subscribed to onDidWriteLine (the common case).
        if (!lineEvent.hasListeners()) { return; }
        lineEvent.fire(toLineEvent(data));
    };
    sessionManager.addLineListener(lineListener);

    const splitListener = (newUri: vscode.Uri, partNumber: number, totalParts: number): void => {
        splitEmitter.fire({ newUri, partNumber, totalParts });
    };
    sessionManager.addSplitListener(splitListener);

    // Session events come from the manager's real start/stop points, so they fire once per
    // captured session with that session's own file (not whichever session had focus).
    sessionManager.setSessionLifecycleListener({
        started: (id, log) => startEmitter.fire(toSessionEvent(id, log)),
        ending: (id, log) => {
            standalone.onSessionEnding(id);
            endEmitter.fire(toSessionEvent(id, log));
        },
    });

    const api = buildApi({ sessionManager, standalone, dailySummary }, {
        onDidWriteLine: lineEvent.event,
        onDidSplitFile: splitEmitter.event,
        onDidStartSession: startEmitter.event,
        onDidEndSession: endEmitter.event,
    });

    return {
        api,
        standalone,
        dispose: () => {
            sessionManager.removeLineListener(lineListener);
            sessionManager.removeSplitListener(splitListener);
            sessionManager.setSessionLifecycleListener(undefined);
            setStandaloneCapture(undefined);
            dailySummary.dispose();
            lineEvent.dispose();
            splitEmitter.dispose();
            startEmitter.dispose();
            endEmitter.dispose();
        },
    };
}

/** Collaborators the API methods call into. */
interface ApiParts {
    readonly sessionManager: SessionManagerImpl;
    readonly standalone: StandaloneCapture;
    readonly dailySummary: DailySummaryCache;
}

/** The four events, built by createApi (which owns their emitters). */
type ApiEvents = Pick<SaropaLogCaptureApi, 'onDidWriteLine' | 'onDidSplitFile' | 'onDidStartSession' | 'onDidEndSession'>;

/** Assemble the API object; methods delegate to small module functions below. */
function buildApi(parts: ApiParts, events: ApiEvents): SaropaLogCaptureApi {
    const { sessionManager } = parts;
    return {
        apiVersion: 3,
        ...events,
        getSessionInfo: (sessionId?: string) => buildSessionInfo(sessionManager, sessionId),
        writeLine: (text: string, options?: WriteLineOptions) => writeApiLines(parts, [text], options)[0],
        writeLines: (lines: readonly string[], options?: WriteLineOptions) => writeApiLines(parts, lines, options),
        insertMarker: (text?: string, sessionId?: string) => insertApiMarker(parts, text, sessionId),
        registerIntegrationProvider: (provider: SaropaIntegrationProvider) => registerProvider(sessionManager, provider),
        getDailySummary: (date: string) => parts.dailySummary.get(date),
        getSignalDelta: (sinceMarkerId: string, untilMarkerId?: string) =>
            getSignalDelta(sessionManager, sinceMarkerId, untilMarkerId),
    };
}

/** Apply WriteLineOptions defaults and map the public source fields to the internal location. */
function toLineOptions(options: WriteLineOptions | undefined): ApiLineOptions {
    const path = options?.sourcePath;
    return {
        category: options?.category ?? 'console',
        timestamp: options?.timestamp ?? new Date(),
        sessionId: options?.sessionId,
        sourceLocation: path ? { path, line: options?.sourceLine, column: options?.sourceColumn } : undefined,
    };
}

/**
 * Shared body of writeLine / writeLines: resolve the session ONCE, then write every line.
 *
 * With no session to land in, a default-target call queues into the standalone session (opening
 * it) and reports `queued`; an explicit unknown `sessionId` is `noSession` (never redirected).
 * While the standalone session is opening, default-target calls also queue so the first lines
 * keep their order instead of racing ahead of lines already waiting.
 */
function writeApiLines(parts: ApiParts, lines: readonly string[], options?: WriteLineOptions): SaropaWriteLineOutcome[] {
    const opts = toLineOptions(options);
    const explicit = opts.sessionId !== undefined;
    const target = !explicit && parts.standalone.isOpening ? undefined : parts.sessionManager.resolveApiTarget(opts.sessionId);
    if (target) { return lines.map((text) => parts.sessionManager.writeLineTo(target, text, opts)); }
    const blocked: SaropaWriteLineOutcome | undefined = explicit ? 'noSession' : parts.standalone.blockedReason();
    if (blocked) {
        traceUnwritten(parts.sessionManager, lines.length, blocked);
        return lines.map(() => blocked);
    }
    for (const text of lines) { parts.standalone.enqueueLine(text, opts); }
    return lines.map((): SaropaWriteLineOutcome => 'queued');
}

/** With diagnosticCapture on, say why API lines were not written (the per-line trace needs a session). */
function traceUnwritten(sessionManager: SessionManagerImpl, count: number, outcome: SaropaWriteLineOutcome): void {
    if (!vscode.workspace.getConfiguration('saropaCapture').get<boolean>('diagnosticCapture', false)) { return; }
    sessionManager.logToOutputChannel(`Capture diagnostic: API writeLine x${count} -> ${outcome} (no capture session)`);
}

/** insertMarker: same session choice and standalone fallback as writeLine. */
function insertApiMarker(parts: ApiParts, text?: string, sessionId?: string): string | undefined {
    const explicit = sessionId !== undefined;
    const target = !explicit && parts.standalone.isOpening ? undefined : parts.sessionManager.resolveApiTarget(sessionId);
    if (target) { return parts.sessionManager.insertMarkerInto(target, text); }
    if (explicit || parts.standalone.blockedReason()) { return undefined; }
    return parts.standalone.enqueueMarker(text);
}

/**
 * Register a provider. A duplicate id is refused by the registry; warn (the caller otherwise has
 * no idea its provider never runs) and return a NO-OP disposable — returning one that calls
 * `unregister(id)` would remove the ORIGINAL provider when the ignored duplicate is disposed.
 */
function registerProvider(sessionManager: SessionManagerImpl, provider: SaropaIntegrationProvider): vscode.Disposable {
    const registry = getDefaultIntegrationRegistry();
    if (!registry.register(provider)) {
        sessionManager.logToOutputChannel(
            `[api] Integration provider id "${provider.id}" is already registered; this registration was ignored.`,
        );
        return new vscode.Disposable(() => { /* nothing was registered */ });
    }
    // Unregister only if this exact provider object still owns the id.
    return new vscode.Disposable(() => {
        if (registry.isRegistered(provider)) { registry.unregister(provider.id); }
    });
}

/** Map an internal line to the public event shape. */
function toLineEvent(data: LineData): SaropaLineEvent {
    return {
        text: data.text,
        isMarker: data.isMarker,
        lineCount: data.lineCount,
        category: data.category,
        timestamp: data.timestamp,
        sourcePath: data.sourcePath,
        sourceLine: data.sourceLine,
        watchHits: data.watchHits,
    };
}

/** Public session event for a capture session, from the session's own context and file. */
function toSessionEvent(debugSessionId: string, log: LogSession): SaropaSessionEvent {
    return {
        debugSessionId,
        debugAdapterType: log.sessionContext.debugAdapterType,
        projectName: log.sessionContext.projectName,
        fileUri: log.fileUri,
    };
}

/**
 * Snapshot of the session writeLine would use for the same `sessionId`. Built from the SAME
 * resolver, so the two can no longer disagree (getSessionInfo used to report the focused debug
 * session, or a fake "active, 0 lines" stub, while writes went nowhere).
 */
function buildSessionInfo(sessionManager: SessionManagerImpl, sessionId?: string): SaropaSessionInfo | undefined {
    const target = sessionManager.resolveApiTarget(sessionId);
    if (!target) { return undefined; }
    const session = target.logSession;
    return {
        isActive: session.state !== 'stopped',
        isPaused: session.state === 'paused',
        lineCount: session.lineCount,
        fileUri: session.fileUri,
        debugAdapterType: session.sessionContext.debugAdapterType,
        projectName: session.sessionContext.projectName,
        debugSessionId: target.key,
    };
}
