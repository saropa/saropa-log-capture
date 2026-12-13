/**
 * One live inspection session against a running Flutter app (VM Service).
 *
 * Collects, for the log of that debug session:
 *  - structured `Flutter.Error` events (summary, library, stack),
 *  - a memory snapshot taken when an error fires (rate limited),
 *  - the app's web requests (`ext.dart.io.getHttpProfile`), refreshed on a timer and at each error.
 *
 * Output goes through two injected sinks so the logic is testable without VS Code:
 * `marker` writes a one-line note into the log, `saveDoc` writes the sidecar document.
 */

import type { VmRpcClient } from './vm-rpc-client';
import {
    errorMarkerText, parseFrameworkError, parseHttpProfile, parseMemory,
    type FrameworkErrorRecord, type HttpRecord, type MemoryRecord,
} from './vm-inspect-format';

/** Sidecar document written to `<log base>.vm-inspect.json`. */
export interface VmInspectDoc {
    readonly version: 1;
    readonly frameworkErrors: Array<FrameworkErrorRecord & { memory?: MemoryRecord }>;
    memory?: MemoryRecord;
    http?: HttpRecord;
}

export interface VmInspectSink {
    marker(text: string): void;
    saveDoc(doc: VmInspectDoc): void;
    log(message: string): void;
}

/** Minimum gap between error snapshots (memory + web requests); the error line itself is never skipped. */
export const SNAPSHOT_COOLDOWN_MS = 10_000;
/** Cap on framework errors kept per log. */
export const MAX_ERRORS = 100;
/** How often the web-request list is refreshed while connected. */
export const HTTP_POLL_MS = 20_000;

export class VmInspectSession {
    readonly doc: VmInspectDoc = { version: 1, frameworkErrors: [] };
    private lastSnapshotAt = 0;
    private timer: ReturnType<typeof setInterval> | undefined;
    private stopped = false;
    private lastHttpKey = '';

    constructor(
        private readonly client: VmRpcClient,
        private readonly sink: VmInspectSink,
        private readonly now: () => number = Date.now,
    ) {}

    /** Subscribe, enable request recording, start polling. Rejects only if the stream cannot be joined. */
    async start(): Promise<void> {
        try {
            await this.client.call('streamListen', { streamId: 'Extension' });
        } catch (e) {
            // 103 = already subscribed (e.g. another tool joined the stream first): fine.
            if (!/already subscribed|103/i.test(String(e))) { throw e; }
        }
        this.client.onEvent((ev) => {
            if (ev.streamId === 'Extension' && ev.event.extensionKind === 'Flutter.Error' && ev.event.extensionData) {
                void this.onFrameworkError(ev.event.extensionData, ev.event.timestamp);
            }
        });
        this.client.onClose(() => this.stop());
        const isolateId = await this.pickIsolateId();
        if (isolateId) {
            await this.client.call('ext.dart.io.httpEnableTimelineLogging', { isolateId, enabled: true })
                .catch((e: unknown) => this.sink.log(`vm-inspect: could not enable web request recording: ${String(e)}`));
        }
        void this.refreshHttp();
        this.timer = setInterval(() => { void this.refreshHttp(); }, HTTP_POLL_MS);
    }

    stop(): void {
        if (this.stopped) { return; }
        this.stopped = true;
        if (this.timer) { clearInterval(this.timer); }
        this.client.close();
        this.sink.saveDoc(this.doc);
    }

    /** The isolate that runs Flutter (has `ext.flutter.*`), else the first. Re-resolved per use: hot restart replaces it. */
    private async pickIsolateId(): Promise<string | undefined> {
        const vm = await this.client.call('getVM');
        const isolates = (Array.isArray(vm.isolates) ? vm.isolates : []) as Array<{ id?: string }>;
        for (const ref of isolates) {
            if (!ref.id) { continue; }
            const iso = await this.client.call('getIsolate', { isolateId: ref.id }).catch(() => undefined);
            const rpcs = (Array.isArray(iso?.extensionRPCs) ? iso.extensionRPCs : []) as string[];
            if (rpcs.some((r) => r.startsWith('ext.flutter.'))) { return ref.id; }
        }
        return isolates[0]?.id;
    }

    private async onFrameworkError(data: Record<string, unknown>, ts?: number): Promise<void> {
        const rec = parseFrameworkError(data, ts);
        const entry: VmInspectDoc['frameworkErrors'][number] = { ...rec };
        let snapshot: MemoryRecord | undefined;
        const t = this.now();
        if (t - this.lastSnapshotAt >= SNAPSHOT_COOLDOWN_MS) {
            this.lastSnapshotAt = t;
            snapshot = await this.snapshotMemory();
            await this.refreshHttp();
            if (snapshot) { entry.memory = snapshot; this.doc.memory = snapshot; }
        }
        if (this.doc.frameworkErrors.length < MAX_ERRORS) { this.doc.frameworkErrors.push(entry); }
        this.sink.marker(errorMarkerText(rec, snapshot, this.doc.http?.failed));
        this.sink.saveDoc(this.doc);
    }

    private async snapshotMemory(): Promise<MemoryRecord | undefined> {
        try {
            const isolateId = await this.pickIsolateId();
            if (!isolateId) { return undefined; }
            const usage = await this.client.call('getMemoryUsage', { isolateId });
            // The class table is the expensive half; losing it still leaves the totals.
            const alloc = await this.client.call('getAllocationProfile', { isolateId }).catch(() => undefined);
            return parseMemory(usage, alloc);
        } catch (e) {
            this.sink.log(`vm-inspect: memory snapshot failed: ${String(e)}`);
            return undefined;
        }
    }

    private async refreshHttp(): Promise<void> {
        if (this.stopped) { return; }
        try {
            const isolateId = await this.pickIsolateId();
            if (!isolateId) { return; }
            const raw = await this.client.call('ext.dart.io.getHttpProfile', { isolateId });
            const http = parseHttpProfile(raw);
            const key = `${http.total}:${http.failed}`;
            this.doc.http = http;
            // Rewrite the sidecar only when the list changed, so an idle app costs no disk writes.
            if (key !== this.lastHttpKey) { this.lastHttpKey = key; this.sink.saveDoc(this.doc); }
        } catch (e) {
            this.sink.log(`vm-inspect: web request fetch failed: ${String(e)}`);
        }
    }
}
