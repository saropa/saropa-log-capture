/**
 * Public-API session resolution for SessionManagerImpl. Split out of session-manager.ts (file
 * length limit) and kept pure so the "which session does an API call land in" rule is unit
 * testable without the VS Code debug API.
 */

import type { LogSession } from '../capture/log-session';
import type { SourceLocation } from '../capture/log-session-helpers';

/** A resolved API write target: the owner id (stable key) and its LogSession. */
export interface ApiTarget {
    /** Owner session id: the id whose start created the LogSession (also its marker key). */
    readonly key: string;
    readonly logSession: LogSession;
}

/** The maps resolution needs, read live from the manager. */
export interface ApiResolveState {
    readonly sessions: ReadonlyMap<string, LogSession>;
    readonly ownerSessionIds: ReadonlySet<string>;
    /** Focused VS Code debug session id, if any. */
    readonly activeDebugSessionId?: string;
    /** Newest owner id (all folders), or null when nothing is captured. */
    readonly mostRecentOwnerId: () => string | null;
}

/**
 * Map an id to its OWNER id. A child debug session (e.g. Flutter's Dart VM) is aliased onto its
 * parent's LogSession; reporting the owner keeps `getSessionInfo().debugSessionId` and marker
 * keys identical no matter which alias the caller named, so getSignalDelta can compare markers
 * written through either id.
 */
function ownerKeyFor(id: string, logSession: LogSession, state: ApiResolveState): string {
    if (state.ownerSessionIds.has(id)) { return id; }
    for (const owner of state.ownerSessionIds) {
        if (state.sessions.get(owner) === logSession) { return owner; }
    }
    return id;
}

/**
 * Resolve where an API call writes.
 *
 * - explicit `sessionId`: that session (or its owner), else nothing — an unknown id must not
 *   silently land in some other session's log;
 * - otherwise the focused debug session's capture;
 * - otherwise the most recently started capture session. Previously the API only ever used the
 *   focused debug session, so a line written while focus sat on an uncaptured session (or on no
 *   session) vanished even though a capture was running.
 */
export function resolveApiTarget(state: ApiResolveState, sessionId?: string): ApiTarget | undefined {
    if (sessionId !== undefined) {
        const named = state.sessions.get(sessionId);
        return named ? { key: ownerKeyFor(sessionId, named, state), logSession: named } : undefined;
    }
    const activeId = state.activeDebugSessionId;
    const active = activeId !== undefined ? state.sessions.get(activeId) : undefined;
    if (activeId !== undefined && active) {
        return { key: ownerKeyFor(activeId, active, state), logSession: active };
    }
    const newest = state.mostRecentOwnerId();
    const fallback = newest ? state.sessions.get(newest) : undefined;
    return newest && fallback ? { key: newest, logSession: fallback } : undefined;
}

/** Per-call API write options after api.ts has applied defaults. */
export interface ApiLineOptions {
    readonly category: string;
    readonly timestamp: Date;
    readonly sessionId?: string;
    readonly sourceLocation?: SourceLocation;
}

/**
 * Observer for capture sessions that really start or stop (a LogSession was created for the id,
 * or is about to be finalized). Drives the public onDidStartSession / onDidEndSession events,
 * which used to fire on every debug-session start/terminate — including sessions capture skipped
 * or merely aliased — and carried whatever session happened to be focused.
 */
export interface SessionLifecycleListener {
    started(debugSessionId: string, logSession: LogSession): void;
    ending(debugSessionId: string, logSession: LogSession): void;
}

/** Holds the single lifecycle listener and isolates its failures from start/stop. */
export class SessionLifecycleNotifier {
    listener: SessionLifecycleListener | undefined;

    constructor(private readonly log: (message: string) => void) {}

    /** Notify; a consumer's event handler must never break session start or stop, so throws are logged. */
    notify(kind: 'started' | 'ending', id: string, logSession: LogSession): void {
        try {
            this.listener?.[kind](id, logSession);
        } catch (err) {
            this.log(`Session ${kind} listener failed: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    /**
     * stopAll (deactivate, capture kill switch) ends every capture: announce each owner first so
     * the public end event is not skipped on those paths.
     */
    notifyAllEnding(ownerSessionIds: ReadonlySet<string>, sessions: ReadonlyMap<string, LogSession>): void {
        for (const id of [...ownerSessionIds]) {
            const owned = sessions.get(id);
            if (owned) { this.notify('ending', id, owned); }
        }
    }
}
