/**
 * Standalone (non-debug) capture for the public API.
 *
 * Before this, `writeLine` / `insertMarker` were no-ops unless a debug session was being
 * captured, so a tool that logs outside a debug run (a build task, a test runner, a language
 * server) had nowhere to write. Now, when an API call has no session to land in, a standalone
 * capture session is opened lazily: same reports folder, header, viewer, session list, split and
 * retention as a debug capture, because it runs through the same start/stop pipeline.
 *
 * Ordering contract: opening a session is async (the file has to be created), so every
 * default-target write made while it opens is queued here and drained, in call order, the
 * moment it is ready. Exactly one session is opened no matter how many calls race to trigger it.
 */

import * as vscode from 'vscode';
import { getConfig } from './modules/config/config';
import type { ApiLineOptions, ApiTarget } from './modules/session/session-manager-api';
import type { SessionManagerImpl } from './modules/session/session-manager';
import { createStandaloneDebugSession, isStandaloneSessionId } from './modules/session/standalone-session';

/** Hooks the debug lifecycle supplies so the standalone session gets the same viewer handling. */
export interface StandaloneHost {
    /** Start capture for the synthetic session and apply the viewer's "session started" state. */
    start(session: vscode.DebugSession): Promise<void>;
    /** Stop and finalize it; `resetUi` false when a debug capture is taking over the viewer. */
    finish(session: vscode.DebugSession, resetUi: boolean): Promise<void>;
}

/** The session-manager surface this module uses (narrow, so tests can fake it). */
export type StandaloneManager = Pick<SessionManagerImpl,
    'resolveApiTarget' | 'writeLineTo' | 'insertMarkerInto' | 'getOwnedSession'
    | 'reserveMarkerId' | 'discardMarkerId' | 'logToOutputChannel'>;

/** A queued API call waiting for the standalone session to open. */
type PendingOp =
    | { readonly kind: 'line'; readonly text: string; readonly options: ApiLineOptions }
    | { readonly kind: 'marker'; readonly text?: string; readonly reservedId: string };

/** Lazily opens, feeds, and closes the API's standalone capture session. */
export class StandaloneCapture {
    private host: StandaloneHost | undefined;
    private opening: Promise<void> | undefined;
    private readonly pending: PendingOp[] = [];
    /** The synthetic debug session of the open standalone capture (needed to stop it). */
    private current: vscode.DebugSession | undefined;
    /** Debug-session capture starts in progress; queued writes wait so they can land there. */
    private debugStartsInFlight = 0;
    private debugSettledWaiters: (() => void)[] = [];
    /**
     * A debug capture finished starting while the standalone session was still opening. Its
     * yieldToDebug found no session to close yet; open() closes the standalone session as soon as
     * it exists instead of leaving it running beside the debug capture. Happens when the two starts
     * are not serialized by the per-folder start lock (multi-root, or a debug session with no
     * workspace folder, such as some Dart launches).
     */
    private yieldRequested = false;

    constructor(private readonly manager: StandaloneManager) {}

    /** Wire the lifecycle hooks (set once the debug lifecycle is registered; undefined detaches). */
    setHost(host: StandaloneHost | undefined): void { this.host = host; }

    /** True while the session is opening: default-target writes must queue to keep their order. */
    get isOpening(): boolean { return this.opening !== undefined; }

    /**
     * Why an API call with no session to land in cannot open a standalone one, or `undefined`
     * if it can. Capture switched off is `disabled`; no workspace folder (nowhere to put the
     * reports folder) or no lifecycle wired yet is `noSession`.
     */
    blockedReason(): 'disabled' | 'noSession' | undefined {
        if (!getConfig().enabled) { return 'disabled'; }
        if (!this.host || !vscode.workspace.workspaceFolders?.length) { return 'noSession'; }
        return undefined;
    }

    /** Queue one line for the session being opened (opening it if needed). */
    enqueueLine(text: string, options: ApiLineOptions): void {
        this.pending.push({ kind: 'line', text, options });
        this.ensureOpening();
    }

    /** Queue a marker; returns an id reserved now and bound to the session once written. */
    enqueueMarker(text: string | undefined): string {
        const reservedId = this.manager.reserveMarkerId();
        this.pending.push({ kind: 'marker', text, reservedId });
        this.ensureOpening();
        return reservedId;
    }

    /** Debug lifecycle: a debug capture start began (queued writes wait for its outcome). */
    beginDebugStart(): void { this.debugStartsInFlight++; }

    /** Debug lifecycle: that start finished (successfully or not). */
    endDebugStart(): void {
        this.debugStartsInFlight = Math.max(0, this.debugStartsInFlight - 1);
        if (this.debugStartsInFlight > 0) { return; }
        const waiters = this.debugSettledWaiters;
        this.debugSettledWaiters = [];
        for (const resolve of waiters) { resolve(); }
    }

    /**
     * A debug capture now exists: finalize the standalone session so default writes go to the
     * debug session (they already resolve there first) and the API log is closed cleanly instead
     * of idling open beside it. Map removal happens synchronously inside `host.finish`.
     */
    yieldToDebug(): Promise<void> {
        // Still opening: nothing to close yet, so defer the yield to the end of open().
        if (!this.current && this.opening) { this.yieldRequested = true; }
        const session = this.current;
        if (!session || !this.host || !this.manager.getOwnedSession(session.id)) { return Promise.resolve(); }
        this.current = undefined;
        return this.host.finish(session, false);
    }

    /** "Stop" command: finalize the standalone session. False when none is open. */
    async stop(): Promise<boolean> {
        // Stop pressed while the session is still opening used to find no session, return false,
        // and leave the session that opened a moment later running. Wait for the open (and the
        // drain of the writes already accepted as `queued`), then close what it opened.
        if (this.opening) { await this.opening; }
        const session = this.current;
        if (!session || !this.host || !this.manager.getOwnedSession(session.id)) { return false; }
        this.current = undefined;
        await this.host.finish(session, true);
        return true;
    }

    /** Session manager: a capture is ending (any path, incl. the kill switch); forget ours. */
    onSessionEnding(debugSessionId: string): void {
        if (isStandaloneSessionId(debugSessionId) && this.current?.id === debugSessionId) {
            this.current = undefined;
        }
    }

    /** Start opening once; concurrent callers share the same attempt. */
    private ensureOpening(): void {
        if (this.opening) { return; }
        this.opening = this.open();
    }

    /**
     * Wait out any debug capture start (queued writes then go to that debug session), open a
     * standalone session if there is still nowhere to write, then drain the queue. `opening` is
     * cleared BEFORE the synchronous drain so a write arriving after it resolves normally — never
     * into a queue nobody will drain again.
     */
    private async open(): Promise<void> {
        this.yieldRequested = false;
        try {
            await this.whenDebugStartsSettled();
            if (!this.manager.resolveApiTarget() && !this.blockedReason()) {
                const folder = vscode.workspace.workspaceFolders![0];
                const session = createStandaloneDebugSession(folder);
                await this.host!.start(session);
                // Not owned: capture was switched off mid-start (the manager reverted it) or the
                // start failed; either way there is no standalone session to track.
                if (this.manager.getOwnedSession(session.id)) { this.current = session; }
                await this.finishIfYieldRequested();
            }
        } catch (err) {
            this.manager.logToOutputChannel(`[api] Standalone capture failed to start: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
            this.yieldRequested = false;
            this.opening = undefined;
            this.drain();
        }
    }

    /**
     * Honor a yield that arrived while opening: close the just-opened standalone session BEFORE
     * the drain, so the queued writes resolve to the debug capture instead of the API log.
     */
    private async finishIfYieldRequested(): Promise<void> {
        const session = this.current;
        if (!this.yieldRequested || !session || !this.host) { return; }
        this.current = undefined;
        await this.host.finish(session, false);
    }

    /** Resolves once no debug capture start is in progress. */
    private whenDebugStartsSettled(): Promise<void> {
        if (this.debugStartsInFlight === 0) { return Promise.resolve(); }
        return new Promise((resolve) => { this.debugSettledWaiters.push(resolve); });
    }

    /** Replay queued calls in order into wherever the API now resolves; log what had nowhere to go. */
    private drain(): void {
        const ops = this.pending.splice(0);
        const target = this.manager.resolveApiTarget();
        if (!target) {
            if (ops.length > 0) {
                this.manager.logToOutputChannel(`[api] Dropped ${ops.length} queued API write(s): no capture session could be opened.`);
            }
            for (const op of ops) { if (op.kind === 'marker') { this.manager.discardMarkerId(op.reservedId); } }
            return;
        }
        for (const op of ops) { this.replay(target, op); }
    }

    /** Write one queued call into the resolved session. */
    private replay(target: ApiTarget, op: PendingOp): void {
        if (op.kind === 'line') {
            this.manager.writeLineTo(target, op.text, op.options);
            return;
        }
        if (!this.manager.insertMarkerInto(target, op.text, op.reservedId)) {
            this.manager.discardMarkerId(op.reservedId);
        }
    }
}

/** The instance created by the API (commands reach it here for "Stop"). */
let instance: StandaloneCapture | undefined;

/** Publish the API's instance (undefined on dispose). */
export function setStandaloneCapture(value: StandaloneCapture | undefined): void { instance = value; }

/** The API's standalone capture, if the API is active. */
export function getStandaloneCapture(): StandaloneCapture | undefined { return instance; }
