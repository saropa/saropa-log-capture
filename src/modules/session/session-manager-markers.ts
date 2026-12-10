/**
 * Marker insertion and standalone-session lookup for SessionManagerImpl, split out to keep
 * session-manager.ts under the file-length limit.
 */

import * as vscode from 'vscode';
import type { LogSession } from '../capture/log-session';
import { markerTextLineNumber } from '../capture/log-session-helpers';
import type { MarkerRegistry } from './session-marker-registry';
import type { LineData } from './session-event-bus';
import type { ApiTarget } from './session-manager-api';
import { isStandaloneSessionId } from './standalone-session';

/** What marker insertion needs from the manager. */
export interface MarkerDeps {
    readonly markerRegistry: MarkerRegistry;
    broadcastLine(data: Omit<LineData, 'watchHits'>): void;
}

/** Marker text plus an optional id reserved before the session existed. */
export interface MarkerRequest {
    readonly customText?: string;
    readonly reservedId?: string;
}

/**
 * Insert a visual marker into a resolved session and return its id (see
 * SessionManagerImpl.insertMarkerInto). `undefined` when the session refuses the append.
 */
export function insertMarkerIntoImpl(deps: MarkerDeps, target: ApiTarget, request: MarkerRequest): string | undefined {
    const { key, logSession } = target;
    const fields = {
        sessionKey: key,
        baseFileName: logSession.baseFileName,
        logDirUri: vscode.Uri.joinPath(logSession.fileUri, '..'),
    };
    // The id is reserved synchronously because the caller needs it now, but its file position
    // is only known once the append queue drains to the marker — `appendMarker` enqueues, it
    // does not write. Reading `physicalLineCount`/`partNumber` here instead would be wrong by
    // the whole queue backlog, and would name the wrong part outright if the queue splits the
    // file before the marker lands, silently moving the getSignalDelta boundary.
    // A reserved id (marker requested while the standalone session was opening) is bound to the
    // real session here; if it was evicted meanwhile, a fresh id is recorded instead.
    const reserved = request.reservedId;
    const markerId = reserved !== undefined && deps.markerRegistry.bind(reserved, fields)
        ? reserved
        : deps.markerRegistry.record(fields);
    const markerText = logSession.appendMarker(request.customText, (position) => {
        deps.markerRegistry.settle(markerId, { partNumber: position.partNumber, physicalLineIndex: position.before });
        // Broadcast from here, not from the enqueue below: until the block lands there is no
        // line number to report and no guarantee it will ever be written at all.
        deps.broadcastLine({
            text: markerText ?? '', isMarker: true, lineCount: logSession.lineCount,
            physicalLineCount: markerTextLineNumber(position.before),
            category: 'marker', timestamp: new Date(),
            logFileUri: logSession.fileUri.fsPath,
        });
    });
    if (!markerText) {
        // Nothing was enqueued (session stopped, or the write stream is gone), so the id would
        // never settle — don't hand the caller an id for a marker that does not exist.
        deps.markerRegistry.discard(markerId);
        return undefined;
    }
    return markerId;
}

/**
 * Reserve a marker id whose session does not exist yet. The owner fields are placeholders
 * (never used for I/O) until insertMarkerIntoImpl binds the real ones.
 */
export function reserveMarkerIdImpl(markerRegistry: MarkerRegistry): string {
    return markerRegistry.record({
        sessionKey: '', baseFileName: '', logDirUri: vscode.Uri.parse('untitled:saropa-marker-reservation'),
    });
}

/** The open standalone (API) session among the owners, if any. */
export function findStandaloneEntry(
    ownerSessionIds: ReadonlySet<string>,
    sessions: ReadonlyMap<string, LogSession>,
): ApiTarget | undefined {
    for (const id of ownerSessionIds) {
        const logSession = isStandaloneSessionId(id) ? sessions.get(id) : undefined;
        if (logSession) { return { key: id, logSession }; }
    }
    return undefined;
}
