/**
 * File splitting logic called by LogSession when split rules fire (lines, bytes, time).
 * Closes the current log stream, opens the next part file, writes a continuation header.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { SplitReason, formatSplitReason } from '../misc/file-splitter';
import { SessionContext, countNewlines, generateContinuationHeader } from './log-session-helpers';

/** State needed to perform a file split. */
export interface SplitContext {
    readonly writeStream: fs.WriteStream;
    readonly logDirPath: string;
    readonly baseFileName: string;
    readonly partNumber: number;
    readonly context: SessionContext;
}

/** Result of a successful file split. */
export interface SplitResult {
    readonly newStream: fs.WriteStream;
    readonly newFileUri: vscode.Uri;
    readonly newPartNumber: number;
    readonly headerBytes: number;
    /** Physical `\n` count in the continuation header, written directly on `newStream` below —
     * bypasses `LogSession.writeBackpressured`, so the caller must fold this into its own
     * physical-line counter itself instead of counting on the choke point to see it. */
    readonly headerLineCount: number;
}

/** Get the filename for a given part number. */
export function getPartFileName(baseFileName: string, partNumber: number): string {
    if (partNumber === 0) {
        return `${baseFileName}.log`;
    }
    const partSuffix = String(partNumber + 1).padStart(3, '0');
    return `${baseFileName}_${partSuffix}.log`;
}

/** Upper bound on same-second collisions to try before falling back to the plain name. */
const maxBaseNameAttempts = 50;

/**
 * Atomically claim a base file name whose first part file does not exist yet, and return it.
 *
 * Names are derived from the start time to the SECOND, and the file is opened for append, so two
 * sessions started in the same second in the same folder used to share one file: both streams
 * appended their header and lines into it, interleaved. Debug sessions mostly avoided this by
 * aliasing onto each other, but the public API's standalone session is deliberately never
 * aliased, so an API write followed by a debug launch in the same second hit it. The exclusive
 * create ('wx') makes the claim race-free; a collision gets a "-2", "-3", ... suffix after the
 * project name, which keeps the date/time prefix every filename parser relies on, and cannot be
 * mistaken for the 3-digit "_002" split-part suffix.
 */
export async function claimUniqueBaseFileName(logDirPath: string, baseFileName: string): Promise<string> {
    for (let n = 1; n <= maxBaseNameAttempts; n++) {
        const candidate = n === 1 ? baseFileName : `${baseFileName}-${n}`;
        try {
            const handle = await fs.promises.open(path.join(logDirPath, getPartFileName(candidate, 0)), 'wx');
            await handle.close();
            return candidate;
        } catch (err) {
            // Only "already exists" means try the next suffix; anything else (permissions, disk)
            // is a real failure the caller's start error handling must see.
            if ((err as NodeJS.ErrnoException).code !== 'EEXIST') { throw err; }
        }
    }
    // Pathological: every suffix taken. Fall back to the old behavior (append) rather than fail.
    return baseFileName;
}

/** Close current file, open new part, write continuation header. */
export async function performFileSplit(
    ctx: SplitContext,
    reason: SplitReason,
): Promise<SplitResult> {
    const nextPart = ctx.partNumber + 1;

    const splitMarker = `\n=== SPLIT: ${formatSplitReason(reason)} — Continued in part ${nextPart + 1} ===\n`;
    ctx.writeStream.write(splitMarker);

    // Resolve on end OR error: the caller (LogSession) holds a permanent 'error' listener on this
    // stream that already logs the failure, and a flush error on the closing part must not abort the
    // split — we still want to open the next part rather than reject and strand a dead writeStream.
    await new Promise<void>((resolve) => {
        ctx.writeStream.once('error', () => resolve());
        ctx.writeStream.end(() => resolve());
    });

    const newFileName = getPartFileName(ctx.baseFileName, nextPart);
    const newFilePath = path.join(ctx.logDirPath, newFileName);
    const newFileUri = vscode.Uri.file(newFilePath);

    const newStream = fs.createWriteStream(newFilePath, {
        flags: 'a',
        encoding: 'utf-8',
    });

    // Write continuation header
    const header = generateContinuationHeader(ctx.context, nextPart, reason, ctx.baseFileName);
    newStream.write(header);

    return {
        newStream,
        newFileUri,
        newPartNumber: nextPart,
        headerBytes: Buffer.byteLength(header, 'utf-8'),
        headerLineCount: countNewlines(header),
    };
}
