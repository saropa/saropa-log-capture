/** Debug session lifecycle subscriptions (start / terminate). */

import * as os from 'os';
import * as vscode from 'vscode';
import { getConfig } from './modules/config/config';
import { setSeverityKeywords } from './modules/analysis/level-classifier';
import { loadPresets } from './modules/storage/filter-presets';
import type { SessionManagerImpl } from './modules/session/session-manager';
import type { ViewerBroadcaster } from './ui/provider/viewer-broadcaster';
import type { SessionHistoryProvider } from './ui/session/session-history-provider';
import type { InlineDecorationsProvider } from './ui/viewer-decorations/inline-decorations';
import type { LogViewerProvider } from './ui/provider/log-viewer-provider';
import type { AiWatcher } from './modules/ai/ai-watcher';
import { hasClaudeProject } from './modules/ai/ai-session-resolver';
import { resolveAndPostCaptureSources } from './modules/integrations/capture-source-states';
import type { StandaloneCapture } from './api-standalone';
import { SESSION_PANEL_ROOT_KEY } from './ui/provider/viewer-handler-wiring';
import type { SessionGroupTracker } from './modules/session/session-group-tracker';

export interface DebugLifecycleDeps {
    readonly context: vscode.ExtensionContext;
    readonly sessionManager: SessionManagerImpl;
    readonly broadcaster: ViewerBroadcaster;
    readonly historyProvider: SessionHistoryProvider;
    readonly inlineDecorations: InlineDecorationsProvider;
    readonly viewerProvider: LogViewerProvider;
    readonly refreshLogContext: () => Promise<void>;
    readonly aiWatcher: AiWatcher;
    /**
     * The public API's standalone (no debug session) capture. Optional so tests can omit it.
     * The public onDidStartSession / onDidEndSession events are no longer fired from here: the
     * session manager raises them at the real capture start/stop points.
     */
    readonly standalone?: StandaloneCapture;
    /** Session-group anchoring state machine \u2014 stamps groupIds on files around DAP session boundaries. */
    readonly sessionGroupTracker: SessionGroupTracker;
}

/** Session ids we've already triggered a late start for (output arrived before onDidStartDebugSession). */
const lateStartTriggered = new Set<string>();

/**
 * Apply UI state after a session has started (shared by onDidStartDebugSession and late-start fallback).
 * Exported for testing — not intended for external callers.
 * @internal
 */
export function applySessionStartedState(
    deps: DebugLifecycleDeps,
    session: vscode.DebugSession,
): void {
    const { context, sessionManager, broadcaster, historyProvider, viewerProvider, aiWatcher, sessionGroupTracker } = deps;
    const activeSession = sessionManager.getActiveSession();
    const filename = sessionManager.getActiveFilename();
    if (filename) { broadcaster.setFilename(filename); }
    broadcaster.setSessionActive(true);
    viewerProvider.setSessionNavInfo(false, false, 0, 0);
    if (activeSession?.fileUri) { broadcaster.setCurrentFile(activeSession.fileUri); }
    // Anchor a session group on this DAP session. Fire-and-forget: grouping is best-effort and
    // must not delay or fail session startup. The tracker swallows and logs its own errors.
    if (activeSession?.fileUri) {
        sessionGroupTracker.onDapSessionStart(activeSession.fileUri, Date.now()).catch(() => {});
    }
    broadcaster.setSplitInfo(1, 1);
    broadcaster.setSessionInfo({
        'Date': new Date().toISOString(),
        'Project': session.workspaceFolder?.name ?? 'Unknown',
        'Debug Adapter': session.type,
        'launch.json': session.configuration.name,
        'VS Code': vscode.version,
        'Extension': `saropa-capture v${context.extension.packageJSON.version ?? '0.0.0'}`,
        'OS': `${os.type()} ${os.release()} (${os.arch()})`,
    });
    const cfg = getConfig();
    if (cfg.exclusions.length > 0) { broadcaster.setExclusions(cfg.exclusions); }
    if (cfg.autoHidePatterns.length > 0) { broadcaster.setAutoHidePatterns(cfg.autoHidePatterns); }
    if (cfg.showElapsedTime) { broadcaster.setShowElapsed(true); }
    setSeverityKeywords(cfg.severityKeywords);
    broadcaster.setErrorClassificationSettings({
        suppressTransientErrors: cfg.suppressTransientErrors ?? false,
        breakOnCritical: cfg.breakOnCritical ?? false,
        levelDetection: cfg.levelDetection ?? "strict",
        stderrTreatAsError: cfg.stderrTreatAsError,
        severityKeywords: cfg.severityKeywords,
    });
    if (cfg.highlightRules.length > 0) { broadcaster.setHighlightRules(cfg.highlightRules); }
    broadcaster.setContextLines(cfg.filterContextLines);
    broadcaster.setContextViewLines(cfg.contextViewLines);
    broadcaster.setCopyContextLines(cfg.copyContextLines);
    broadcaster.setPresets(loadPresets());
    // Clear any stale Logs panel root override so the panel reverts to the
    // workspace default — which matches the session's log directory for standalone
    // workspaces. Without this, a folder previously chosen via "Browse" persists
    // across debug sessions and shows logs from a different project.
    context.workspaceState.update(SESSION_PANEL_ROOT_KEY, undefined);
    historyProvider.setActiveUri(activeSession?.fileUri);
    historyProvider.refresh();
    startAiWatcherIfEnabled(cfg, session, aiWatcher).catch(() => {});
}

/** Register onDidStartDebugSession and onDidTerminateDebugSession handlers. */
export function registerDebugLifecycle(deps: DebugLifecycleDeps): void {
    const { context, sessionManager, broadcaster, sessionGroupTracker } = deps;
    deps.standalone?.setHost({
        start: (s) => startStandaloneCapture(deps, s),
        finish: (s, resetUi) => finishStandaloneCapture(deps, s, resetUi),
    });

    // When output is buffered and no log session exists (e.g. Dart/Cursor never fired onDidStartDebugSession),
    // try to start capture using the active debug session so dart run and similar still get logs.
    // NOTE: Don't require active.id === sessionId — Flutter creates parent + child sessions with
    // different IDs. Output arrives on the child (Dart VM) but activeDebugSession is the parent
    // (Flutter). An exact-match check would silently skip capture for the entire session.
    sessionManager.setOnOutputBufferedWithNoSession((_sessionId: string) => {
        const active = vscode.debug.activeDebugSession;
        if (!active) { return; }
        if (lateStartTriggered.has(active.id)) { return; }
        lateStartTriggered.add(active.id);
        void startDebugCapture(deps, active).then(() => {
            broadcaster.setPaused(false);
            applySessionStartedState(deps, active);
        }).catch(() => { /* avoid unhandled rejection if startSession fails */ });
    });

    context.subscriptions.push(
        vscode.debug.onDidStartDebugSession(async (session) => {
            try {
                broadcaster.setPaused(false);
                await startDebugCapture(deps, session);
                applySessionStartedState(deps, session);
                // Refresh the Filters-panel capture-source status now that a session is live —
                // this is what flips adb Logcat from "on" to "streaming (device)" or "idle".
                void resolveAndPostCaptureSources((m) => broadcaster.postToWebview(m));
            } catch (err) {
                // Log failures — without this, async rejections are silently swallowed by VS Code's
                // event infrastructure and the session is invisibly dropped.
                const msg = err instanceof Error ? err.message : String(err);
                sessionManager.logToOutputChannel(`onDidStartDebugSession failed: ${msg} (type=${session.type} id=${session.id})`);
            }
        }),
        vscode.debug.onDidTerminateDebugSession(async (session) => {
            lateStartTriggered.delete(session.id);
            // An uncaptured debug session ending while the API's standalone capture runs must not
            // reset the viewer or close the standalone session's group: neither belongs to it.
            if (!sessionManager.hasSession(session.id) && sessionManager.getStandaloneEntry()) { return; }
            const ending = sessionManager.getActiveSession();
            // Close the session group before stopSession() runs \u2014 the sweep re-scans the log
            // directory to catch sidecars that integration providers wrote during the session
            // (e.g. adb-logcat.ts:onSessionEnd creates `.logcat.log` at this moment).
            // Best-effort: failures here must not block the session stop flow.
            if (ending?.fileUri) {
                await sessionGroupTracker.onDapSessionEnd(ending.fileUri).catch(() => {});
            }
            // Session end: stop session, clear broadcaster/history/decorations, update nav.
            await sessionManager.stopSession(session);
            resetViewerAfterStop(deps);
        }),
    );

    // Attach to a debug session that was already running before the extension activated.
    // Covers window reload, extension host restart, and late activation scenarios where
    // onDidStartDebugSession never fires for the existing session.
    attachToExistingSession(deps);
}

/**
 * If a debug session is already active when the extension activates (e.g. after
 * a window reload or extension host restart), start capture for it immediately.
 * Without this, onDidStartDebugSession never fires for the pre-existing session
 * and the log is invisible in the Logs panel.
 */
function attachToExistingSession(deps: DebugLifecycleDeps): void {
    const { sessionManager, broadcaster } = deps;
    const active = vscode.debug.activeDebugSession;
    if (!active) { return; }
    if (sessionManager.hasSession(active.id)) { return; }
    // Mark as late-start so the buffered-output callback doesn't race with us.
    lateStartTriggered.add(active.id);
    void startDebugCapture(deps, active).then(() => {
        broadcaster.setPaused(false);
        applySessionStartedState(deps, active);
    }).catch(() => { /* startSession logs its own errors */ });
}

/** Viewer/history state after a capture stops (shared by debug terminate and standalone Stop). */
function resetViewerAfterStop(deps: DebugLifecycleDeps): void {
    const { broadcaster, historyProvider, inlineDecorations, refreshLogContext, aiWatcher } = deps;
    broadcaster.setSessionActive(false);
    // Session ended: revert the capture-source status to its configured ('on'/'off') state.
    void resolveAndPostCaptureSources((m) => broadcaster.postToWebview(m));
    historyProvider.setActiveUri(undefined);
    historyProvider.refresh();
    inlineDecorations.clearAll();
    refreshLogContext().catch(() => {});
    aiWatcher.stop();
}

/**
 * Start capture for a real debug session. Brackets the start for the standalone controller (API
 * writes queued meanwhile wait and then land in this debug session), and once the debug session
 * is captured, finalizes the API's standalone session so default API writes have one home.
 */
async function startDebugCapture(deps: DebugLifecycleDeps, session: vscode.DebugSession): Promise<void> {
    const { sessionManager, context, standalone } = deps;
    standalone?.beginDebugStart();
    try {
        await sessionManager.startSession(session, context);
        if (sessionManager.hasSession(session.id)) { void standalone?.yieldToDebug(); }
    } finally {
        standalone?.endDebugStart();
    }
}

/** StandaloneHost.start: same start pipeline and viewer state as a debug capture. */
async function startStandaloneCapture(deps: DebugLifecycleDeps, session: vscode.DebugSession): Promise<void> {
    const { sessionManager, context, broadcaster } = deps;
    await sessionManager.startSession(session, context);
    if (!sessionManager.getOwnedSession(session.id)) { return; }
    broadcaster.setPaused(false);
    applySessionStartedState(deps, session);
    void resolveAndPostCaptureSources((m) => broadcaster.postToWebview(m));
}

/**
 * StandaloneHost.finish: stop and finalize the standalone session. `stopSession` is called
 * FIRST and synchronously so the session leaves the manager's maps before any await (a debug
 * capture taking over must not see it); the session group is closed afterwards.
 */
async function finishStandaloneCapture(
    deps: DebugLifecycleDeps,
    session: vscode.DebugSession,
    resetUi: boolean,
): Promise<void> {
    const owned = deps.sessionManager.getOwnedSession(session.id);
    const stopping = deps.sessionManager.stopSession(session);
    if (owned) { await deps.sessionGroupTracker.onDapSessionEnd(owned.fileUri).catch(() => {}); }
    await stopping;
    if (resetUi) { resetViewerAfterStop(deps); }
}

async function startAiWatcherIfEnabled(
    cfg: ReturnType<typeof getConfig>,
    session: vscode.DebugSession,
    aiWatcher: AiWatcher,
): Promise<void> {
    const ai = cfg.aiActivity;
    if (!ai.enabled && !ai.autoDetect) { return; }
    const workspacePath = session.workspaceFolder?.uri.fsPath;
    if (!workspacePath) { return; }
    if (!ai.enabled && ai.autoDetect) {
        const hasProject = await hasClaudeProject(workspacePath);
        if (!hasProject) { return; }
    }
    const lookbackMs = ai.lookbackMinutes * 60 * 1000;
    await aiWatcher.start(workspacePath, { lookbackMs });
}
