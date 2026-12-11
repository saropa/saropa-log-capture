/**
 * Active-session actions: toggle pause, clear, write, stop-all.
 * Extracted from session-manager.ts to keep that file under the 300-line limit.
 */

import type { LogSession } from '../capture/log-session';
import type { EarlyOutputBuffer } from './session-event-bus';

export interface TogglePauseDeps {
    readonly logSession: LogSession;
    setPaused(v: boolean): void;
}

/** Toggle pause/resume on the given log session. Returns the new paused state (or undefined). */
export function togglePauseOn(deps: TogglePauseDeps): boolean | undefined {
    const { logSession, setPaused } = deps;
    if (logSession.state === 'recording') {
        logSession.pause();
        setPaused(true);
        return true;
    }
    if (logSession.state === 'paused') {
        logSession.resume();
        setPaused(false);
        return false;
    }
    return undefined;
}

export interface StopAllDeps {
    readonly sessions: Map<string, LogSession>;
    readonly ownerSessionIds: Set<string>;
    readonly ownerSessionCreatedAt: Map<string, number>;
    readonly childToParentId: Map<string, string>;
    readonly bufferingLoggedFor: Set<string>;
    readonly earlyBuffer: EarlyOutputBuffer;
    clearBufferTimeoutState(): void;
    /**
     * Run the FULL per-session stop (the same one a debug-session end uses): flush, integration
     * providers' onSessionEnd (metadata + sidecars), scans, metadata save. Removes the owner from
     * `sessions` / `ownerSessionIds` itself.
     */
    finalizeOwner(ownerId: string): Promise<void>;
    /**
     * Where a failed finalization is reported (stop-all must still close every other session).
     * Named after the manager's own method so the manager can pass itself as these deps.
     */
    logToOutputChannel(message: string): void;
}

/**
 * Stop all sessions and clear all associated bookkeeping state. Called on deactivate and when the
 * capture switch is turned off.
 *
 * Every owner is finalized through `finalizeOwner`. This used to only call `LogSession.stop()`
 * (close the file), so on those two paths the integration providers' onSessionEnd never ran and
 * their metadata and sidecar files (logcat, terminal, database tail, ...) were lost, even though
 * the kill-switch comment claimed the end providers ran.
 *
 * Owners are finalized ONE AT A TIME: several providers keep module-level state (the adb logcat
 * process, the external-log tailers, the database tail), so two concurrent onSessionEnd runs could
 * hand one session's buffered output to the other's sidecar.
 */
export async function stopAllSessions(deps: StopAllDeps): Promise<void> {
    deps.earlyBuffer.clear();
    deps.childToParentId.clear();
    deps.ownerSessionCreatedAt.clear();
    deps.bufferingLoggedFor.clear();
    deps.clearBufferTimeoutState();
    // Snapshot: finalizeOwner mutates ownerSessionIds while we iterate.
    for (const ownerId of [...deps.ownerSessionIds]) {
        try {
            await deps.finalizeOwner(ownerId);
        } catch (err) {
            // One session's failed finalization must not leave the others open.
            deps.logToOutputChannel(`[capture] Failed to finalize session ${ownerId}: ${err instanceof Error ? err.message : String(err)}`);
        }
    }
    // What is left are aliases (a child debug session sharing its parent's LogSession, already
    // finalized above) or a session whose finalization threw: close their files. stop() is a
    // no-op for an already-stopped session, and the Set dedupes shared instances.
    const leftovers = new Set<LogSession>(deps.sessions.values());
    await Promise.allSettled([...leftovers].map(s => s.stop()));
    deps.sessions.clear();
    deps.ownerSessionIds.clear();
}
