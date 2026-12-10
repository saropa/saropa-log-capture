/**
 * Identity of the standalone (non-debug) capture session the public API opens when a caller
 * writes while no debug session is being captured.
 *
 * The standalone session runs through the exact same start/stop pipeline as a debug session
 * (header, integrations, split, retention, viewer, session list), driven by a synthetic
 * `vscode.DebugSession` object. Its id carries a fixed prefix so the session manager can keep it
 * out of the DAP-only paths: routing stray debug-adapter output, aliasing a new debug session
 * onto a "recent" owner, and replaying other sessions' early-buffered output. Without that
 * exclusion a debug launch would be glued onto the API's log file.
 */

import type * as vscode from 'vscode';

/** Prefix of every standalone session id; never produced by VS Code (its ids are UUIDs). */
export const standaloneSessionIdPrefix = 'saropa-api-standalone-';

/** Debug "adapter type" recorded in the standalone session's header and metadata. */
export const standaloneSessionType = 'saropa-api';

/** True for ids minted by {@link createStandaloneDebugSession}. */
export function isStandaloneSessionId(id: string): boolean {
    return id.startsWith(standaloneSessionIdPrefix);
}

/** Monotonic suffix so a session started right after a stop never reuses the previous id. */
let standaloneSeq = 0;

/**
 * Build the synthetic debug session that drives a standalone capture. It satisfies the full
 * `vscode.DebugSession` shape (no cast) so the start pipeline needs no special cases;
 * `customRequest` rejects because there is no debug adapter to talk to.
 */
export function createStandaloneDebugSession(folder: vscode.WorkspaceFolder): vscode.DebugSession {
    standaloneSeq++;
    const id = `${standaloneSessionIdPrefix}${Date.now().toString(36)}-${standaloneSeq}`;
    return {
        id,
        type: standaloneSessionType,
        name: 'Saropa Capture API',
        workspaceFolder: folder,
        configuration: { type: standaloneSessionType, name: 'Saropa Capture API', request: 'launch' },
        customRequest: () => Promise.reject(new Error('A standalone capture session has no debug adapter.')),
        getDebugProtocolBreakpoint: () => Promise.resolve(undefined),
    };
}

/** Owner ids without the standalone session — the set every DAP-only path must use. */
export function dapOwnerIds(ownerSessionIds: ReadonlySet<string>): Set<string> {
    const out = new Set<string>();
    for (const id of ownerSessionIds) {
        if (!isStandaloneSessionId(id)) { out.add(id); }
    }
    return out;
}
