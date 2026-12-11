import * as vscode from 'vscode';
import { getConfig, SaropaLogCaptureConfig } from '../config/config';
import { SessionManager, DapOutputBody } from '../capture/tracker';
import { LogSession } from '../capture/log-session';
import { StatusBar } from '../../ui/shared/status-bar';
import { KeywordWatcher } from '../features/keyword-watcher';
import { FloodGuard } from '../capture/flood-guard';
import { SpamSuppressor, parseSpamPatterns } from '../capture/spam-suppressor';
import { ExclusionRule } from '../features/exclusion-matcher';
import { AutoTagger } from '../misc/auto-tagger';
import { DapDirection } from '../capture/dap-formatter';
import { SessionMetadataStore } from './session-metadata';
import { MarkerRegistry, type MarkerRecord } from './session-marker-registry';
import { LineData, EarlyOutputBuffer } from './session-event-bus';
import { addListener, removeListener, type LineListener, type SplitListener } from './session-manager-listeners';
import { processOutputEvent, processApiWriteLine, processDapMessage } from './session-manager-events';
import { resolveEffectiveSessionId } from './session-manager-routing';
import { stopSessionImpl, buildStopSessionDeps, type StopSessionDepsSource } from './session-manager-stop';
import {
    getSingleRecentOwnerSession as getSingleRecentOwnerSessionImpl,
    clearBufferTimeoutState as clearBufferTimeoutStateImpl,
    getMostRecentOwnerSessionId as getMostRecentOwnerSessionIdImpl,
    createWatcher as createWatcherImpl,
    broadcastLine as broadcastLineImpl,
    broadcastSplit as broadcastSplitImpl,
    withStartLock,
} from './session-manager-internals';
import { runStartSequenceImpl, type StartSequenceDeps } from './session-manager-start-sequence';
import { togglePauseOn, stopAllSessions, type StopAllDeps } from './session-manager-actions';
import type { ProjectIndexer } from '../project-indexer/project-indexer';
import { getDefaultIntegrationRegistry } from '../integrations';
import {
    resolveApiTarget, SessionLifecycleNotifier,
    type ApiTarget, type ApiLineOptions, type SessionLifecycleListener,
} from './session-manager-api';
import { dapOwnerIds } from './standalone-session';
import { insertMarkerIntoImpl, reserveMarkerIdImpl, findStandaloneEntry } from './session-manager-markers';
import type { SaropaWriteLineOutcome } from '../../api-types';
export { LineData, LineListener, SplitListener, SessionLifecycleListener };


/**
 * Manages active debug log sessions, bridges DAP output to LogSession,
 * and broadcasts written lines to registered listeners (e.g. sidebar viewer).
 */
export class SessionManagerImpl implements SessionManager {
    private readonly sessions = new Map<string, LogSession>();
    /** Debug session id -> debug target process ID (from DAP process event). */
    private readonly processIds = new Map<string, number>();
    /** Child session id -> parent session id. Used when child starts before parent (e.g. Dart VM before Flutter). */
    private readonly childToParentId = new Map<string, string>();
    /** Owner session id -> creation time (ms). Used for fallback when child has no parentSession set. */
    private readonly ownerSessionCreatedAt = new Map<string, number>();
    private readonly ownerSessionIds = new Set<string>();
    /** Session ids we've already logged "buffering output" for (avoid log spam). */
    private readonly bufferingLoggedFor = new Set<string>();
    /** Session ids we've logged "output written" for (diagnosticCapture, once per session). */
    private readonly diagnosticWrittenLoggedFor = new Set<string>();
    /** First time we buffered output for a session id (for timeout warning). */
    private readonly firstBufferTime = new Map<string, number>();
    /** Session ids we've already warned about buffer timeout (once per id). */
    private readonly bufferTimeoutWarnedFor = new Set<string>();
    private readonly lineListeners: LineListener[] = [];
    private readonly splitListeners: SplitListener[] = [];
    private watcher: KeywordWatcher;
    private readonly floodGuard = new FloodGuard();
    private readonly spamSuppressor = new SpamSuppressor();
    private exclusionRules: ExclusionRule[] = [];
    private categoryCounts: Record<string, number> = {};
    /** Categories already reported as dropped by the captureAll whitelist (log each once). */
    private readonly droppedCategoriesLogged = new Set<string>();
    /** Exclusion patterns already reported as having hidden a line (log each once). */
    private readonly excludedRulesLogged = new Set<string>();
    private sessionStartTime = 0;
    private floodSuppressedTotal = 0;
    private autoTagger: AutoTagger | null = null;
    private readonly metadataStore = new SessionMetadataStore();
    private readonly markerRegistry = new MarkerRegistry();
    private readonly earlyBuffer = new EarlyOutputBuffer();
    /** Called when output is buffered and no log session exists (e.g. Dart/Cursor never fired onDidStartDebugSession). */
    private onOutputBufferedWithNoSession: ((sessionId: string) => void) | undefined;
    /** Cached config snapshot — avoids 30+ cfg.get() calls per DAP message. */
    private cachedConfig: SaropaLogCaptureConfig = getConfig();
    private projectIndexer: ProjectIndexer | null = null;
    /** Observer for the write-time active-session line count; see setActiveLineCountObserver (M1). */
    private activeLineCountObserver?: (n: number) => void;
    /** Raises SessionLifecycleListener callbacks (set by the public API bridge). */
    private readonly lifecycle = new SessionLifecycleNotifier((m) => this.outputChannel.appendLine(m));
    /** Times stopAll has run; a start that sees it change mid-flight reverts its new session. */
    private stopAllCount = 0;

    constructor(
        private readonly statusBar: StatusBar,
        private readonly outputChannel: vscode.OutputChannel,
    ) {
        this.watcher = createWatcherImpl();
    }

    /** Refresh the cached config (call on settings change). */
    refreshConfig(config?: SaropaLogCaptureConfig): void {
        this.cachedConfig = config ?? getConfig();
        const flush = this.spamSuppressor.setPatterns(parseSpamPatterns(this.cachedConfig.spamPatterns));
        if (flush) {
            // Pattern list changed mid-burst — write the old burst's summary to the active session.
            const session = this.getActiveSession();
            if (session) {
                session.appendLine(flush.summary, 'system', flush.timestamp);
            }
        }
    }

    /** Set project indexer for inline reports index updates after session finalization. */
    setProjectIndexer(indexer: ProjectIndexer | null): void {
        this.projectIndexer = indexer;
    }

    /**
     * Register an observer for the active-session line count. Fired from the write queue's
     * write-time callback (not at enqueue), so consumers (e.g. the history tree) don't lag the
     * file by the queue depth. The status bar is updated on the same callback (M1).
     */
    setActiveLineCountObserver(fn: ((n: number) => void) | undefined): void {
        this.activeLineCountObserver = fn;
    }

    /**
     * When output is buffered and no log session exists (e.g. onDidStartDebugSession never fired for this adapter),
     * the extension can try to start capture using the active debug session. Set by extension-lifecycle.
     */
    setOnOutputBufferedWithNoSession(callback: ((sessionId: string) => void) | undefined): void {
        this.onOutputBufferedWithNoSession = callback;
    }

    get activeSessionCount(): number { return this.ownerSessionIds.size; }

    /** Register the observer for real capture start/stop (one listener: the public API bridge). */
    setSessionLifecycleListener(listener: SessionLifecycleListener | undefined): void {
        this.lifecycle.listener = listener;
    }

    /** Write a message to the extension's output channel. */
    logToOutputChannel(message: string): void { this.outputChannel.appendLine(message); }

    /** Register a listener that receives every line written to the log. */
    addLineListener(listener: LineListener): void { addListener(this.lineListeners, listener); }

    /** Remove a previously registered line listener. */
    removeLineListener(listener: LineListener): void { removeListener(this.lineListeners, listener); }

    /** Register a listener for file split events. */
    addSplitListener(listener: SplitListener): void { addListener(this.splitListeners, listener); }

    /** Remove a previously registered split listener. */
    removeSplitListener(listener: SplitListener): void { removeListener(this.splitListeners, listener); }

    /** Called by the DAP tracker for every output event. */
    onOutputEvent(sessionId: string, body: DapOutputBody, workspaceFolder?: vscode.WorkspaceFolder): void {
        // Kill switch (first touch): when capture is disabled, do zero per-event work — bail before
        // session-id routing runs. resolveEffectiveSessionId can trigger a late startSession attempt
        // (onOutputBufferedWithNoSession) that startSession then rejects on `enabled=false` anyway, so
        // routing every DAP event while off is wasted work. processOutputEvent has its own gate (the
        // unit-tested contract surface); this caller-level guard makes the switch's zero-activity
        // promise literal for the live DAP path.
        if (!this.cachedConfig.enabled) { return; }
        const effectiveSessionId = resolveEffectiveSessionId(sessionId, {
            sessions: this.sessions,
            // The API's standalone session is not a debug session: debug-adapter output for an
            // unknown id must never be routed into it (and must still trigger the late start).
            ownerSessionIds: this.dapOwnerIdsView(),
            ownerSessionCreatedAt: this.ownerSessionCreatedAt,
            bufferingLoggedFor: this.bufferingLoggedFor,
            bufferTimeoutWarnedFor: this.bufferTimeoutWarnedFor,
            firstBufferTime: this.firstBufferTime,
            diagnosticWrittenLoggedFor: this.diagnosticWrittenLoggedFor,
            config: this.cachedConfig,
            outputChannel: this.outputChannel,
            onOutputBufferedWithNoSession: this.onOutputBufferedWithNoSession,
            // Bug 034: thread the folder through so the multi-owner fallback can exclude
            // sessions opened for a different workspace folder.
            getMostRecentOwnerSessionId: (wf) => this.getMostRecentOwnerSessionId(wf, true),
        }, workspaceFolder);
        const counters = { categoryCounts: this.categoryCounts, floodSuppressedTotal: this.floodSuppressedTotal };
        processOutputEvent(
            {
                sessions: this.sessions, earlyBuffer: this.earlyBuffer, config: this.cachedConfig,
                exclusionRules: this.exclusionRules, floodGuard: this.floodGuard,
                spamSuppressor: this.spamSuppressor,
                outputChannel: this.outputChannel, droppedCategoriesLogged: this.droppedCategoriesLogged,
                excludedRulesLogged: this.excludedRulesLogged,
            },
            { counters, broadcastLine: (data) => this.broadcastLine(data) }, effectiveSessionId, body,
        );
        this.floodSuppressedTotal = counters.floodSuppressedTotal;
    }

    /** Called by the DAP tracker for all protocol messages (verbose mode). */
    onDapMessage(sessionId: string, msg: unknown, direction: DapDirection): void {
        processDapMessage({ config: this.cachedConfig, sessions: this.sessions }, sessionId, msg, direction);
    }

    /** Called by the DAP tracker when a process event with systemProcessId is received. */
    onProcessId(sessionId: string, processId: number): void {
        this.processIds.set(sessionId, processId);
        // Forward to all streaming providers that care about PID filtering; a provider's throw is
        // logged to the output channel (like every other provider hook) instead of vanishing.
        getDefaultIntegrationRegistry().dispatchProcessId(processId, (m) => this.outputChannel.appendLine(m));
    }

    /** Start capturing a debug session. */
    async startSession(
        session: vscode.DebugSession,
        context: vscode.ExtensionContext,
    ): Promise<void> {
        // Serialize starts per workspace. Without this, two simultaneous
        // onDidStartDebugSession events (Flutter parent + Dart VM child, or
        // compound launches) can both fall through aliasing checks and create
        // duplicate LogSession instances for the same timestamp-derived filename.
        const key = session.workspaceFolder?.uri.fsPath ?? '__no_workspace__';
        await withStartLock(key, () => this.runStartSequence(session, context));
    }

    /** Run the aliasing-then-create sequence — serialized by startSession. */
    private async runStartSequence(
        session: vscode.DebugSession,
        context: vscode.ExtensionContext,
    ): Promise<void> {
        const deps: StartSequenceDeps = {
            sessions: this.sessions,
            ownerSessionIds: this.ownerSessionIds,
            ownerSessionCreatedAt: this.ownerSessionCreatedAt,
            childToParentId: this.childToParentId,
            earlyBuffer: this.earlyBuffer,
            outputChannel: this.outputChannel,
            statusBar: this.statusBar,
            onActiveLineCount: (n) => this.activeLineCountObserver?.(n),
            floodGuard: this.floodGuard,
            spamSuppressor: this.spamSuppressor,
            categoryCounts: this.categoryCounts,
            getSingleRecentOwnerSession: (w, wf) => this.getSingleRecentOwnerSession(w, wf),
            broadcastSplit: (uri, totalParts) => this.broadcastSplit(uri, totalParts),
            // Reuse the same private broadcastLine the DAP output path calls, so streaming
            // integrations (adb logcat) started during initializeSession reach the live viewer
            // instead of only appearing after a file reload (bug_010).
            broadcastLine: (data) => this.broadcastLine(data),
            onOutputEvent: (id, b) => this.onOutputEvent(id, b),
            clearBufferTimeoutState: () => this.clearBufferTimeoutState(),
            setExclusionRules: (r) => { this.exclusionRules = r; },
            setAutoTagger: (a) => { this.autoTagger = a; },
            setSessionStartTime: (v) => { this.sessionStartTime = v; },
            setFloodSuppressedTotal: (v) => { this.floodSuppressedTotal = v; },
        };
        const wasOwner = this.ownerSessionIds.has(session.id);
        // Detects a stopAll (capture switch off, deactivate) that ran while this start was in flight.
        const stopAllsBefore = this.stopAllCount;
        /* Re-sync cachedConfig to the snapshot the orchestrator started with,
           so subsequent event handlers see the same values. */
        this.cachedConfig = await runStartSequenceImpl(deps, session, context);
        // Only a start that CREATED a LogSession for this id is a capture start; skipped
        // (capture disabled) and aliased (child of a captured parent) starts are not.
        const created = this.sessions.get(session.id);
        if (wasOwner || !created || !this.ownerSessionIds.has(session.id)) { return; }
        // Capture switched off (or the extension deactivating) while this start was creating the
        // file: stopAll ran before the session was published to the maps, so it missed it and the
        // log would stay open (and keep taking API writes) after everything was "stopped".
        // Finalize it now, unannounced. The config check also covers a switch-off whose listener
        // has not run yet.
        if (this.stopAllCount !== stopAllsBefore || !getConfig().enabled) {
            this.outputChannel.appendLine(`Session start reverted: capture was stopped during start (type=${session.type})`);
            await this.finalizeOwner(session.id, session.type);
            return;
        }
        this.lifecycle.notify('started', session.id, created);
    }

    /** Stop and finalize a debug session's log file. */
    async stopSession(session: vscode.DebugSession): Promise<void> {
        // Announce before finalizing so listeners still see the live file (same contract the
        // public onDidEndSession always documented). Aliased children are not owners: no event.
        const owned = this.getOwnedSession(session.id);
        if (owned) { this.lifecycle.notify('ending', session.id, owned); }
        await this.finalizeOwner(session.id, session.type);
    }

    /**
     * Get the active LogSession for the current debug session — or, when the focused debug
     * session is not captured (or there is none), the public API's standalone session if one is
     * open. That fallback is what lets Pause, Clear, Open and the viewer act on a capture that has
     * no debug session behind it.
     */
    getActiveSession(): LogSession | undefined {
        const active = vscode.debug.activeDebugSession;
        const captured = active ? this.sessions.get(active.id) : undefined;
        return captured ?? this.getStandaloneEntry()?.logSession;
    }

    /** The open standalone (API) session, if any. */
    getStandaloneEntry(): ApiTarget | undefined {
        return findStandaloneEntry(this.ownerSessionIds, this.sessions);
    }

    /** LogSession created by `debugSessionId` itself (not an alias), if still live. */
    getOwnedSession(debugSessionId: string): LogSession | undefined {
        return this.ownerSessionIds.has(debugSessionId) ? this.sessions.get(debugSessionId) : undefined;
    }

    /** Where a public API call with this `sessionId` (or none) lands; see resolveApiTarget. */
    resolveApiTarget(sessionId?: string): ApiTarget | undefined {
        return resolveApiTarget({
            sessions: this.sessions,
            ownerSessionIds: this.ownerSessionIds,
            activeDebugSessionId: vscode.debug.activeDebugSession?.id,
            mostRecentOwnerId: () => this.getMostRecentOwnerSessionId(undefined, false),
        }, sessionId);
    }

    /** Last write time (ms since epoch) for the active session. */
    getActiveLastWriteTime(): number | undefined { return this.getActiveSession()?.lastWriteTime; }

    /** Get the log file path for the active session (relative or full). */
    getActiveFilename(): string | undefined {
        const uri = this.getActiveSession()?.fileUri;
        return uri ? vscode.workspace.asRelativePath(uri, false) : undefined;
    }

    /** Check if a debug session already has an active log session. */
    hasSession(sessionId: string): boolean { return this.sessions.has(sessionId); }

    /**
     * Write text into an already-resolved API target (public API). Returns the outcome so the
     * caller learns why a line was not recorded instead of it vanishing.
     */
    writeLineTo(target: ApiTarget, text: string, options: ApiLineOptions): SaropaWriteLineOutcome {
        const counters = { categoryCounts: this.categoryCounts, floodSuppressedTotal: this.floodSuppressedTotal };
        const outcome = processApiWriteLine(
            {
                config: this.cachedConfig, exclusionRules: this.exclusionRules, floodGuard: this.floodGuard,
                spamSuppressor: this.spamSuppressor, outputChannel: this.outputChannel,
            },
            { counters, broadcastLine: (data) => this.broadcastLine(data) },
            { session: target.logSession, text, ...options },
        );
        this.floodSuppressedTotal = counters.floodSuppressedTotal;
        return outcome;
    }

    /**
     * Insert a visual marker into a resolved session and return an opaque id usable with
     * {@link waitForMarkerPosition} (and the public `getSignalDelta` API) to correlate what happened
     * after this point.
     *
     * `reservedId` lets the API hand out an id BEFORE the session exists (a marker written while
     * the standalone session is still opening); the reservation is bound to the session here.
     *
     * `undefined` when the session refuses the append — a stopped session or a dead write
     * stream — since an id for a marker that will never be written could never resolve.
     */
    insertMarkerInto(target: ApiTarget, customText?: string, reservedId?: string): string | undefined {
        return insertMarkerIntoImpl(
            { markerRegistry: this.markerRegistry, broadcastLine: (data) => this.broadcastLine(data) },
            target, { customText, reservedId },
        );
    }

    /** Insert a marker into the session the API resolves for `sessionId` (palette/viewer use none). */
    insertMarker(customText?: string, sessionId?: string): string | undefined {
        const target = this.resolveApiTarget(sessionId);
        return target ? this.insertMarkerInto(target, customText) : undefined;
    }

    /**
     * Reserve a marker id for a marker that will be written once its session opens. The owner
     * fields are placeholders (never used for I/O) until insertMarkerInto binds the real ones.
     */
    reserveMarkerId(): string {
        return reserveMarkerIdImpl(this.markerRegistry);
    }

    /** Drop a reservation whose marker can no longer be written (the session never opened). */
    discardMarkerId(markerId: string): void { this.markerRegistry.discard(markerId); }

    /**
     * Resolve a marker id, waiting up to `timeoutMs` for a still-queued marker write to land.
     * Backs `getSignalDelta`, which cannot slice the log until the boundary is known.
     */
    waitForMarkerPosition(markerId: string, timeoutMs: number): Promise<MarkerRecord | undefined> {
        return this.markerRegistry.waitForPosition(markerId, timeoutMs);
    }

    /** Current physical line count of the live part of the session owning `sessionKey`, if alive. */
    getLiveSessionState(sessionKey: string): { readonly partNumber: number; readonly physicalLineCount: number } | undefined {
        const session = this.sessions.get(sessionKey);
        if (!session) { return undefined; }
        return { partNumber: session.partNumber, physicalLineCount: session.physicalLineCount };
    }

    /** Toggle pause/resume on the active session. Returns the new paused state. */
    togglePause(): boolean | undefined {
        const logSession = this.getActiveSession();
        if (!logSession) { return undefined; }
        return togglePauseOn({ logSession, setPaused: (v) => this.statusBar.setPaused(v) });
    }

    /** Clear the active session's line count and viewer. */
    clearActiveSession(): void {
        const logSession = this.getActiveSession();
        if (!logSession) { return; }
        logSession.clear();
        this.statusBar.updateLineCount(0);
    }

    /**
     * Stop and fully finalize every session, debug and standalone alike (deactivate, capture
     * switch off): each owner goes through the same stopSessionImpl a debug-session end uses, so
     * integration providers' onSessionEnd still writes its metadata and sidecars on these paths.
     */
    async stopAll(): Promise<void> {
        this.stopAllCount++;
        // stopAll (deactivate, capture kill switch) ends every capture: announce each owner first
        // so the public end event is not skipped on these paths.
        this.lifecycle.notifyAllEnding(this.ownerSessionIds, this.sessions);
        // Cast: the manager's private fields and methods (sessions, finalizeOwner,
        // clearBufferTimeoutState, ...) carry exactly the StopAllDeps names; methods are called
        // on the deps object, so `this` stays bound to the manager.
        await stopAllSessions(this as unknown as StopAllDeps);
    }

    /**
     * Full stop of one session by id: stopSessionImpl over this manager's state (shared by stop,
     * stop-all and the start revert). stopAll passes only the id: the DebugSession object is not
     * kept, so the adapter type defaults to the one in the session's own context.
     */
    private finalizeOwner(id: string, type = this.sessions.get(id)?.sessionContext.debugAdapterType ?? 'unknown'): Promise<void> {
        // Cast: buildStopSessionDeps expects public shape; we pass this (private fields match at runtime).
        return stopSessionImpl({ id, type }, buildStopSessionDeps(this as unknown as StopSessionDepsSource));
    }

    /** Get the keyword watcher instance (for external access to counts). */
    getWatcher(): KeywordWatcher { return this.watcher; }

    /** Recreate the keyword watcher from current config. */
    refreshWatcher(): void { this.watcher = createWatcherImpl(); }

    // Bug 034: workspaceFolder forwarded to the impl's folder guard, which refuses to
    // return a candidate LogSession opened for a different workspace root.
    private getSingleRecentOwnerSession(
        windowMs: number,
        workspaceFolder?: vscode.WorkspaceFolder,
    ): { sid: string; logSession: LogSession } | null {
        // DAP-only path (aliasing a new debug session): never alias onto the API's standalone session.
        return getSingleRecentOwnerSessionImpl(
            this.dapOwnerIdsView(), this.ownerSessionCreatedAt, this.sessions, windowMs, workspaceFolder,
        );
    }

    private clearBufferTimeoutState(): void {
        clearBufferTimeoutStateImpl(this.firstBufferTime, this.bufferTimeoutWarnedFor);
    }

    /** Newest owner; `dapOnly` excludes the standalone session (for debug-output routing). */
    private getMostRecentOwnerSessionId(workspaceFolder: vscode.WorkspaceFolder | undefined, dapOnly: boolean): string | null {
        const owners = dapOnly ? this.dapOwnerIdsView() : this.ownerSessionIds;
        return getMostRecentOwnerSessionIdImpl(owners, this.ownerSessionCreatedAt, this.sessions, workspaceFolder);
    }

    /** Owner ids minus the standalone session; the live set itself when there is none (no copy per event). */
    private dapOwnerIdsView(): Set<string> {
        return this.getStandaloneEntry() ? dapOwnerIds(this.ownerSessionIds) : this.ownerSessionIds;
    }

    private broadcastLine(data: Omit<LineData, 'watchHits'>): void {
        broadcastLineImpl(data, {
            watcher: this.watcher,
            lineListeners: this.lineListeners,
            statusBar: this.statusBar,
            autoTagger: this.autoTagger,
        });
    }

    private broadcastSplit(newUri: vscode.Uri, totalParts: number): void {
        broadcastSplitImpl(newUri, totalParts, this.splitListeners);
    }
}
