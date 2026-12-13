/**
 * Persistent JSON-RPC client for the Dart VM Service WebSocket (live app inspection).
 *
 * Unlike the one-shot screenshot call (`vm-service-screenshot.ts`), inspection needs a
 * lasting connection: `Flutter.Error` events arrive on the `Extension` stream and only
 * reach a subscriber that stays connected. The socket is injected so the request/reply
 * and event routing can be unit-tested without a running app.
 *
 * Every failure is soft. Inspection is evidence gathering and must never disturb the
 * debug session: calls reject with an Error, the caller logs it, and capture carries on.
 */

/** The slice of a WebSocket this client needs (satisfied by the `ws` package). */
export interface VmSocket {
    send(data: string): void;
    close(): void;
    on(event: 'open', cb: () => void): void;
    on(event: 'message', cb: (data: unknown) => void): void;
    on(event: 'close', cb: () => void): void;
    on(event: 'error', cb: (err: Error) => void): void;
}

/** One VM Service stream event (`method: streamNotify`). */
export interface VmStreamEvent {
    readonly streamId: string;
    readonly event: {
        readonly kind?: string;
        readonly extensionKind?: string;
        readonly extensionData?: Record<string, unknown>;
        readonly timestamp?: number;
    };
}

/** Reject a call whose reply never arrives (a paused isolate would otherwise hang it forever). */
const CALL_TIMEOUT_MS = 8000;

interface Pending {
    readonly resolve: (v: Record<string, unknown>) => void;
    readonly reject: (e: Error) => void;
    readonly timer: ReturnType<typeof setTimeout>;
}

export class VmRpcClient {
    private nextId = 1;
    private readonly pending = new Map<string, Pending>();
    private readonly listeners: Array<(e: VmStreamEvent) => void> = [];
    private closeListeners: Array<() => void> = [];
    private closed = false;

    private constructor(private readonly socket: VmSocket) {
        socket.on('message', (data) => this.onMessage(String(data)));
        socket.on('close', () => this.onClosed());
        socket.on('error', () => this.onClosed());
    }

    /** Connect and resolve once the socket is open. Rejects if it fails to open. */
    static connect(makeSocket: () => VmSocket): Promise<VmRpcClient> {
        return new Promise((resolve, reject) => {
            const socket = makeSocket();
            let opened = false;
            socket.on('open', () => { opened = true; resolve(new VmRpcClient(socket)); });
            socket.on('error', (err) => { if (!opened) { reject(new Error(`VM Service connect failed: ${err.message}`)); } });
            socket.on('close', () => { if (!opened) { reject(new Error('VM Service socket closed before opening')); } });
        });
    }

    /** Send one request and resolve with its `result` object. */
    call(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
        if (this.closed) { return Promise.reject(new Error('VM Service connection closed')); }
        const id = String(this.nextId++);
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`VM Service call ${method} timed out after ${CALL_TIMEOUT_MS}ms`));
            }, CALL_TIMEOUT_MS);
            this.pending.set(id, { resolve, reject, timer });
            try {
                this.socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
            } catch (e) {
                clearTimeout(timer);
                this.pending.delete(id);
                reject(e instanceof Error ? e : new Error(String(e)));
            }
        });
    }

    /** Subscribe to stream events (after `streamListen`). */
    onEvent(cb: (e: VmStreamEvent) => void): void { this.listeners.push(cb); }

    /** Notified once when the socket closes or errors. */
    onClose(cb: () => void): void { this.closeListeners.push(cb); }

    get isClosed(): boolean { return this.closed; }

    close(): void {
        if (this.closed) { return; }
        try { this.socket.close(); } catch { /* already dead */ }
        this.onClosed();
    }

    private onMessage(raw: string): void {
        let msg: { id?: unknown; result?: Record<string, unknown>; error?: { message?: unknown }; method?: string; params?: VmStreamEvent };
        try { msg = JSON.parse(raw); } catch { return; }
        if (msg.method === 'streamNotify' && msg.params) {
            for (const cb of this.listeners) { try { cb(msg.params); } catch { /* listener bug must not kill the socket */ } }
            return;
        }
        if (typeof msg.id !== 'string') { return; }
        const p = this.pending.get(msg.id);
        if (!p) { return; }
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) { p.reject(new Error(String(msg.error.message ?? 'VM Service error'))); }
        else { p.resolve(msg.result ?? {}); }
    }

    private onClosed(): void {
        if (this.closed) { return; }
        this.closed = true;
        for (const [id, p] of this.pending) {
            clearTimeout(p.timer);
            p.reject(new Error('VM Service connection closed'));
            this.pending.delete(id);
        }
        const cbs = this.closeListeners;
        this.closeListeners = [];
        for (const cb of cbs) { try { cb(); } catch { /* ignore */ } }
    }
}
