/**
 * Writes debug output to a log file. Created by session-lifecycle.initializeSession;
 * receives lines from SessionManager (DAP → tracker → SessionManager → appendLine).
 * Handles file splitting, deduplication, max lines, and markers.
 */

import * as vscode from 'vscode';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { SaropaLogCaptureConfig } from '../config/config';
import { Deduplicator } from './deduplication';
import { FileSplitter, SplitReason } from '../misc/file-splitter';
import {
    SessionContext,
    SourceLocation,
    countNewlines,
    generateBaseFileName,
    formatMarkerLine,
    formatQueuedLine,
    type WriteCallback,
    generateContextHeader,
    getLogDirUri,
} from './log-session-helpers';
import { claimUniqueBaseFileName, getPartFileName, performFileSplit } from './log-session-split';
import { logExtensionError } from '../misc/extension-logger';
export type { SessionContext, WriteCallback, WritePosition } from './log-session-helpers';

export type SessionState = 'recording' | 'paused' | 'stopped';

export type LineCountCallback = (count: number) => void;

/** Callback for when a split occurs. */
export type SplitCallback = (newUri: vscode.Uri, partNumber: number, reason: SplitReason) => void;

export class LogSession {
    private _state: SessionState = 'recording';
    /** Cumulative lines captured for the whole session (never reset by a split) — what the status
     * bar's "N lines" figure reports, and what `lineCount` exposes. NOT the split-gating counter;
     * see `_partLineCount` for that. */
    private _lineCount = 0;
    /** Lines written to the CURRENT part, reset on every split — the actual value `maxLines`/
     * `splitter.evaluate` gate against. `_lineCount` cannot be reused for this: it is intentionally
     * cumulative (see its own comment), so once it first crossed `maxLines` it would stay past
     * threshold forever, turning every later line into its own one-line file instead of periodic
     * rotation. */
    private _partLineCount = 0;
    /**
     * True count of physical lines written to the CURRENT part file, counted at the single choke
     * point every write passes through (`writeBackpressured`) — unlike `_lineCount`/`_partLineCount`,
     * which both deliberately skip header/DAP/marker writes (see their own comments) and are
     * therefore NOT the file's actual line number. A consumer that needs "what line of the file is
     * this" (screenshot capture recording where in the log a picture was taken) must read this
     * counter, never `_lineCount` — reusing a line-count field not meant for this purpose is exactly
     * the bug this field exists to fix: every capture's recorded line silently drifted earlier than
     * its true position by (header lines) + (DAP lines so far) + (3 per marker), growing throughout
     * the session, which surfaced as screenshots attaching to the wrong screen in the flow map.
     */
    private _physicalLineCount = 0;
    private _fileUri: vscode.Uri | undefined;
    private writeStream: fs.WriteStream | undefined;
    /** Guard flag — prevents writes to a stream being closed during split. */
    private splitting = false;
    /** Guard flag — prevents concurrent queue processors. */
    private processingQueue = false;
    /**
     * Single ordered write queue. Captured lines AND infrastructure writes (markers, DAP, header
     * lines) all flow through this so they can never interleave mid-write or bypass split accounting.
     * 'line' items are formatted + counted; 'raw' items are pre-formatted blocks (`countsAsLine`
     * decides whether they advance the line count — markers do, DAP/header don't).
     */
    private readonly pendingLines: Array<
        | { readonly kind: 'line'; readonly text: string; readonly category: string; readonly timestamp: Date; readonly sourceLocation?: SourceLocation; readonly onWritten?: WriteCallback }
        | { readonly kind: 'raw'; readonly block: string; readonly countsAsLine: boolean; readonly onWritten?: WriteCallback }
    > = [];
    private readonly deduplicator: Deduplicator;
    private readonly splitter: FileSplitter;

    // Split tracking
    private _partNumber = 0;
    private _bytesWritten = 0;
    private _partStartTime = Date.now();
    private _lastLineTime = 0;
    private _lastWriteTime = 0;
    private _previousTimestamp: Date | undefined;
    private _baseFileName = '';
    private onSplit?: SplitCallback;

    get state(): SessionState { return this._state; }
    get lineCount(): number { return this._lineCount; }
    /** Physical line count in the CURRENT part file — see the field's own doc comment. */
    get physicalLineCount(): number { return this._physicalLineCount; }
    get fileUri(): vscode.Uri { return this._fileUri!; }
    get partNumber(): number { return this._partNumber; }
    /** Base file name (no `.log`/`_NNN.log` suffix) shared by every part this session ever splits
     *  into — see {@link getPartFileName}. Lets a caller (e.g. the signal-delta reader) enumerate
     *  all parts of this session on disk regardless of which part is currently live. */
    get baseFileName(): string { return this._baseFileName; }
    get bytesWritten(): number { return this._bytesWritten; }
    get startTime(): number { return this._partStartTime; }
    /** Time (ms since epoch) of last write to this session (for "recent updates" UI). */
    get lastWriteTime(): number { return this._lastWriteTime; }
    /** Session context (for integration API). */
    get sessionContext(): SessionContext { return this.context; }

    constructor(
        private readonly context: SessionContext,
        private readonly config: SaropaLogCaptureConfig,
        private readonly onLineCountChanged: LineCountCallback
    ) {
        this.deduplicator = new Deduplicator();
        this.splitter = new FileSplitter(config.splitRules);
    }

    /** Set a callback for when the file splits. */
    setSplitCallback(callback: SplitCallback): void {
        this.onSplit = callback;
    }

    /** The ONLY place `_lineCount`/`_partLineCount` advance — a future write path that bumps one
     * without the other silently reintroduces the drift `_partLineCount` exists to prevent (see its
     * own comment). Every "a line was written" site must call this instead of touching either field
     * directly. */
    private bumpLineCounters(): void {
        this._lineCount++; this._partLineCount++;
    }

    /**
     * Attach a permanent `'error'` listener to a write stream.
     *
     * A Node stream that emits `'error'` with NO listener throws an uncaught exception that takes
     * down the extension host — so disk-full, a revoked permission, or the file being deleted by an
     * external tool mid-capture would crash the whole pipeline instead of degrading. The file on disk
     * is append-only and never truncated, so everything written before the failure survives; here we
     * just log and drop the stream so subsequent appends no-op (appendLine guards on `!writeStream`)
     * rather than throw. Must be attached to every stream the moment it is created.
     */
    private attachStreamErrorHandler(stream: fs.WriteStream): void {
        stream.on('error', (err) => {
            logExtensionError('logSession.writeStream', err);
            if (this.writeStream === stream) { this.writeStream = undefined; }
        });
    }

    /**
     * Write to `stream` honoring backpressure.
     *
     * When the OS write buffer is full, `write()` returns `false`. The append queue here is strictly
     * serialized (one `processPendingLines` loop at a time), so without awaiting `'drain'` a fast
     * producer on a slow disk keeps calling `write()` and Node grows its internal buffer without
     * bound — memory pressure that can spike the extension host on a large, sustained log burst.
     * Awaiting `'drain'` paces the queue to actual disk throughput. (This is throughput/memory
     * hygiene, not data loss — Node still buffers and eventually flushes; the crash-on-error path is
     * handled separately by the permanent `'error'` listener.)
     *
     * Resolve on `'error'`/`'close'` as well as `'drain'`: if the stream dies mid-await (disk full,
     * file removed by an external tool), `'drain'` will never fire, so waiting only on it would hang
     * the queue forever. The permanent error handler has already logged and nulled the stream by then,
     * and every append guards on a missing stream, so resolving early here is safe.
     */
    private async writeBackpressured(stream: fs.WriteStream, data: string): Promise<void> {
        // The single point every write passes through, so counting newlines HERE (not per call
        // site) can never drift from what the file actually contains — see `_physicalLineCount`.
        this._physicalLineCount += countNewlines(data);
        if (stream.write(data)) { return; }
        await new Promise<void>((resolve) => {
            const done = (): void => {
                stream.removeListener('drain', done);
                stream.removeListener('error', done);
                stream.removeListener('close', done);
                resolve();
            };
            stream.on('drain', done);
            stream.on('error', done);
            stream.on('close', done);
        });
    }

    /** Create log directory, open first part file, write context header (and optional integration header lines). */
    async start(extraHeaderLines?: readonly string[]): Promise<void> {
        const logDirUri = getLogDirUri(this.context, this.config);
        const logDirPath = logDirUri.fsPath;

        await fs.promises.mkdir(logDirPath, { recursive: true });

        // Generate base filename (without part suffix), claimed exclusively so a second session
        // started in the same second gets its own file instead of appending into this one.
        this._baseFileName = await claimUniqueBaseFileName(
            logDirPath, generateBaseFileName(this.context.projectName, this.context.date),
        );
        const fileName = getPartFileName(this._baseFileName, this._partNumber);
        const filePath = path.join(logDirPath, fileName);
        this._fileUri = vscode.Uri.file(filePath);

        this.writeStream = fs.createWriteStream(filePath, { flags: 'a', encoding: 'utf-8' });
        this.attachStreamErrorHandler(this.writeStream);

        const header = generateContextHeader(this.context, this.config, extraHeaderLines);
        await this.writeBackpressured(this.writeStream, header);
        this._bytesWritten = Buffer.byteLength(header, 'utf-8');
        this._partStartTime = Date.now();
    }

    /**
     * Queue one captured line for writing.
     *
     * `options.onWritten` fires when the line actually reaches the file, carrying its true
     * {@link WritePosition}. Anything that needs this line's file line number — or that must not
     * claim the line exists until it does — has to go through that callback: this method only
     * enqueues, so reading `physicalLineCount` after it returns reports where the file was before
     * the queue backlog drained, and reports a line that a dead stream may never write at all.
     */
    appendLine(
        text: string,
        category: string,
        timestamp: Date,
        options?: { readonly sourceLocation?: SourceLocation; readonly onWritten?: WriteCallback },
    ): void {
        if (this._state !== 'recording' || !this.writeStream) {
            return;
        }
        this.pendingLines.push({ kind: 'line', text, category, timestamp, sourceLocation: options?.sourceLocation, onWritten: options?.onWritten });
        this.processPendingLines().catch((e) => { console.error('Log append queue failed:', e); });
    }

    /** Process append queue in strict order and split before writes when needed. */
    private async processPendingLines(): Promise<void> {
        if (this.processingQueue) {
            return;
        }
        this.processingQueue = true;
        try {
            while (this.pendingLines.length > 0) {
                if (!this.writeStream) { return; }
                const next = this.pendingLines[0];
                // Captured lines only flow while recording; if paused, leave them (and anything
                // queued behind) until resume. Raw items (markers/header) still flush while paused,
                // matching the pre-queue behavior where a marker could be inserted while paused.
                if (next.kind === 'line' && this._state !== 'recording') { return; }
                if (next.kind === 'line') {
                    await this.writeQueuedLine(next);
                } else {
                    await this.writeQueuedRaw(next);
                }
                this.pendingLines.shift();
                this._lastWriteTime = Date.now();
                if (next.kind === 'line' || next.countsAsLine) { this._lastLineTime = this._lastWriteTime; }
                this.onLineCountChanged(this._lineCount);
            }
        } finally {
            this.processingQueue = false;
        }
    }

    /** Format and write one queued captured line (split-accounted, counted). */
    private async writeQueuedLine(
        item: { text: string; category: string; timestamp: Date; sourceLocation?: SourceLocation; onWritten?: WriteCallback },
    ): Promise<void> {
        await this.splitBeforeNextLineIfNeeded(item.text);
        // Captured AFTER the split above, so `before` names the part the line really lands in.
        const before = this._physicalLineCount;
        const formatted = formatQueuedLine(item, this.config, this._previousTimestamp);
        this._previousTimestamp = item.timestamp;
        // Capture-side dedup intentionally bypassed (2026.04 unified-line-collapsing rethink — the
        // viewer folds visually); each line is written 1:1 so file line numbers match the app output.
        if (await this.writeProcessedLines([formatted])) {
            this.reportWritten(item.onWritten, before);
        }
    }

    /** Write one pre-formatted block (marker / DAP / header) in queue order, split-accounted by size. */
    private async writeQueuedRaw(item: { block: string; countsAsLine: boolean; onWritten?: WriteCallback }): Promise<void> {
        // Split before writing so a marker can't push a part past its limits (the old direct-write
        // path skipped this); the block doubles as the "next text" for the byte-size split check.
        await this.splitBeforeNextLineIfNeeded(item.block);
        if (!this.writeStream) { return; }
        const before = this._physicalLineCount;
        await this.writeBackpressured(this.writeStream, item.block);
        this._bytesWritten += Buffer.byteLength(item.block, 'utf-8');
        if (item.countsAsLine) { this.bumpLineCounters(); }
        this.reportWritten(item.onWritten, before);
    }

    /**
     * Hand a queued write's true position to its observer.
     *
     * Guarded because these observers are no longer the caller's own synchronous frame — they now
     * run inside the append queue, so an exception from one (a viewer line listener, say) would
     * abort the queue loop and strand every line behind it. A broken observer must cost its own
     * notification, never the log.
     */
    private reportWritten(onWritten: WriteCallback | undefined, before: number): void {
        if (!onWritten) { return; }
        const position = { partNumber: this._partNumber, before, after: this._physicalLineCount };
        try { onWritten(position); }
        catch (err) { logExtensionError('logSession.onWritten', err instanceof Error ? err : String(err)); }
    }

    /** Wait until buffered appendLine calls are flushed to disk. */
    private async drainPendingLines(): Promise<void> {
        while (this.pendingLines.length > 0 || this.processingQueue) {
            if (!this.processingQueue && this.pendingLines.length > 0) {
                await this.processPendingLines();
                continue;
            }
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
    }

    /** Rotate part when max line threshold or explicit split rules are reached. */
    private async splitBeforeNextLineIfNeeded(nextText: string): Promise<void> {
        if (!this.writeStream) {
            return;
        }
        if (this.config.maxLines > 0 && this._partLineCount >= this.config.maxLines) {
            await this.performSplit({ type: 'lines', count: this._partLineCount });
        }
        const splitResult = this.splitter.evaluate({
            lineCount: this._partLineCount,
            bytesWritten: this._bytesWritten,
            startTime: this._partStartTime,
            lastLineTime: this._lastLineTime,
        }, nextText);
        if (splitResult.shouldSplit && splitResult.reason) {
            await this.performSplit(splitResult.reason);
        }
    }

    /**
     * Write deduplicated lines and rotate mid-batch instead of dropping newest output.
     *
     * Returns false when the stream died part-way and something was NOT written, so the caller can
     * withhold the write-time notification: reporting a position for a line the file never received
     * is precisely the viewer/file disagreement this reporting exists to prevent.
     */
    private async writeProcessedLines(lines: readonly string[]): Promise<boolean> {
        for (const line of lines) {
            if (!this.writeStream) { return false; }
            if (this.config.maxLines > 0 && this._partLineCount >= this.config.maxLines) {
                await this.performSplit({ type: 'lines', count: this._partLineCount });
            }
            if (!this.writeStream) { return false; }
            const lineData = line + '\n';
            await this.writeBackpressured(this.writeStream, lineData);
            this._bytesWritten += Buffer.byteLength(lineData, 'utf-8');
            this.bumpLineCounters();
        }
        return true;
    }

    /**
     * Insert a visual marker/separator into the log file.
     * Bypasses deduplication — markers should never be grouped.
     *
     * @param onWritten - Optional {@link WriteCallback}, invoked with the marker block's true
     *   {@link WritePosition} when the queue reaches it. Never fires if `undefined` is returned
     *   here, and never fires for a marker still queued when the session is cleared, or stopped
     *   while paused.
     * @returns The marker text written, or undefined if not recording.
     */
    appendMarker(customText?: string, onWritten?: WriteCallback): string | undefined {
        if (this._state === 'stopped' || !this.writeStream) {
            return undefined;
        }

        const markerLine = formatMarkerLine(customText);

        // Enqueue rather than write directly so the marker can't interleave with queued lines or skip
        // split accounting. The text is returned synchronously for the caller's viewer broadcast; the
        // file write and line-count bump happen when the queue reaches this entry.
        this.pendingLines.push({ kind: 'raw', block: markerLine + '\n', countsAsLine: true, onWritten });
        this.processPendingLines().catch((e) => { console.error('Log append queue failed:', e); });
        return markerLine.trim();
    }

    /**
     * Append a pre-formatted DAP protocol line to the log file.
     * Bypasses deduplication and does not increment _lineCount
     * (DAP lines are diagnostic infrastructure, not user output).
     */
    appendDapLine(formatted: string): void {
        if (this._state !== 'recording' || !this.writeStream) {
            return;
        }
        // Enqueue so DAP lines stay ordered with captured output (does not advance the line count).
        this.pendingLines.push({ kind: 'raw', block: formatted + '\n', countsAsLine: false });
        this.processPendingLines().catch((e) => { console.error('Log append queue failed:', e); });
    }

    /**
     * Append extra header lines (e.g. from async build/CI). Call only while recording.
     * Does not increment _lineCount; used for late-arriving integration header data.
     */
    appendHeaderLines(lines: readonly string[]): void {
        if (this._state !== 'recording' || !this.writeStream || lines.length === 0) {
            return;
        }
        // Enqueue so late integration header lines stay ordered with captured output (not counted).
        const block = '\n' + lines.join('\n') + '\n';
        this.pendingLines.push({ kind: 'raw', block, countsAsLine: false });
        this.processPendingLines().catch((e) => { console.error('Log append queue failed:', e); });
    }

    /** Manually trigger a file split. */
    async splitNow(): Promise<void> {
        if (this._state === 'stopped' || !this.writeStream) {
            return;
        }
        await this.performSplit({ type: 'manual' });
    }

    /** Perform a file split: close current stream, open new part file, notify listeners. */
    private async performSplit(reason: SplitReason): Promise<void> {
        if (!this.writeStream || this.splitting) {
            return;
        }

        this.splitting = true;
        try {
            const result = await performFileSplit({
                writeStream: this.writeStream,
                logDirPath: getLogDirUri(this.context, this.config).fsPath,
                baseFileName: this._baseFileName,
                partNumber: this._partNumber,
                context: this.context,
            }, reason);

            this.writeStream = result.newStream;
            // Re-arm crash protection on the freshly opened part. The new stream's writes (including
            // the continuation header written inside performFileSplit) emit 'error' asynchronously,
            // so attaching here — synchronously after the await resolves — wins the race.
            this.attachStreamErrorHandler(this.writeStream);
            this._fileUri = result.newFileUri;
            this._partNumber = result.newPartNumber;
            this._bytesWritten = result.headerBytes;
            // maxLines is a PER-PART threshold ("Split file after this many lines" — see the
            // setting's own description), mirroring how _bytesWritten above already resets per part
            // for maxSizeKB. _partLineCount (not the cumulative _lineCount the status bar reports)
            // exists to gate it: without a per-part reset here, the split check would stay past
            // threshold forever after the first split, turning every subsequent line into its own
            // file instead of periodic rotation. _lineCount itself stays cumulative — resetting it
            // here would make the status bar's "N lines" figure drop after every split, which reads
            // as data loss to a user watching it climb.
            this._partLineCount = 0;
            // A split opens a NEW file whose own physical line numbering starts at 1, so this counter
            // must restart too — it tracks the CURRENT part, mirroring what a reader of that one file
            // would count. Seeded from the continuation header's own line count (performFileSplit
            // writes that header directly on the raw stream, bypassing writeBackpressured, so it can't
            // be seen by the choke point that increments this counter on every other write) rather than
            // reset to a flat 0, so a picture taken right after a split still lands on the correct line.
            this._physicalLineCount = result.headerLineCount;
            this._partStartTime = Date.now(); this._lastLineTime = 0;
        } finally {
            this.splitting = false;
        }

        this.onSplit?.(this._fileUri, this._partNumber, reason);
    }

    pause(): void {
        if (this._state === 'recording') {
            this._state = 'paused';
        }
    }

    resume(): void {
        if (this._state === 'paused') {
            this._state = 'recording';
        }
    }

    async stop(): Promise<void> {
        if (this._state === 'stopped') {
            return;
        }

        // Preserve newest output by flushing any queued appendLine calls before closing.
        await this.drainPendingLines();
        this._state = 'stopped';

        // Capture-side deduplication bypassed — no pending fold buffer to flush.
        // (See the drainPendingLines comment for the "every raw line is written"
        //  rationale.) Kept calling deduplicator.flush() for defensive state
        // reset in case a future code path resurfaces capture-side folding.
        if (this.writeStream) {
            this.deduplicator.flush(); /* no-op under bypass; discards any state. */

            const footer = `\n=== SESSION END — ${new Date().toISOString()} — ${this._lineCount} lines ===\n`;
            this.writeStream.write(footer);

            // Resolve on end OR error: the permanent error handler already logged/dropped the stream,
            // so a final-flush failure must still let stop() complete rather than reject and leave the
            // session finalize path hanging. `once` avoids leaking the listener on the happy path.
            await new Promise<void>((resolve) => {
                this.writeStream!.once('error', () => resolve());
                this.writeStream!.end(() => resolve());
            });
        }

        this.onLineCountChanged(this._lineCount);
    }

    clear(): void {
        this._lineCount = 0; this._partLineCount = 0; this._physicalLineCount = 0;
        // Dropping the queue here means any marker still waiting in it never reports a position,
        // so its registry entry stays unsettled rather than resolving to a stale one.
        this._previousTimestamp = undefined; this.pendingLines.length = 0;
        this.deduplicator.reset();
        this.onLineCountChanged(0);
    }

}

