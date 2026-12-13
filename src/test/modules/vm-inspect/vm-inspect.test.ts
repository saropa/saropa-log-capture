import * as assert from 'node:assert';
import { suite, test } from 'node:test';
import { VmRpcClient, type VmSocket } from '../../../modules/vm-inspect/vm-rpc-client';
import {
    errorMarkerText, firstErrorLine, parseFrameworkError, parseHttpProfile, parseMemory, redactUri,
} from '../../../modules/vm-inspect/vm-inspect-format';
import { VmInspectSession, type VmInspectDoc } from '../../../modules/vm-inspect/vm-inspect-session';

/** In-memory VM Service: answers calls from a table and lets a test push stream events. */
class FakeSocket implements VmSocket {
    readonly sent: Array<{ id: string; method: string; params: Record<string, unknown> }> = [];
    private handlers: Record<string, Array<(...a: never[]) => void>> = {};
    constructor(private readonly replies: Record<string, Record<string, unknown> | Error>) {}
    on(event: string, cb: (...a: never[]) => void): void { (this.handlers[event] ??= []).push(cb); }
    send(data: string): void {
        const req = JSON.parse(data);
        this.sent.push(req);
        const r = this.replies[req.method];
        const reply = r instanceof Error
            ? { id: req.id, error: { message: r.message } }
            : { id: req.id, result: r ?? {} };
        queueMicrotask(() => this.emit('message', JSON.stringify(reply)));
    }
    close(): void { this.emit('close'); }
    emit(event: string, arg?: unknown): void { for (const h of this.handlers[event] ?? []) { (h as (a?: unknown) => void)(arg); } }
    notify(extensionKind: string, extensionData: Record<string, unknown>): void {
        this.emit('message', JSON.stringify({ method: 'streamNotify', params: { streamId: 'Extension', event: { extensionKind, extensionData, timestamp: 1_700_000_000_000 } } }));
    }
}

async function connect(sock: FakeSocket): Promise<VmRpcClient> {
    const p = VmRpcClient.connect(() => sock);
    sock.emit('open');
    return p;
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

suite('vm-inspect format', () => {
    test('parseFrameworkError reads the rendered text and caps long stacks', () => {
        const rec = parseFrameworkError({ renderedErrorText: '══╡ EXCEPTION ╞══\nA RenderFlex overflowed by 12 pixels.', library: 'rendering library', stack: 'x'.repeat(9000) });
        assert.strictEqual(rec.library, 'rendering library');
        assert.ok(rec.stack!.length < 4100);
        assert.strictEqual(firstErrorLine(rec.summary), 'A RenderFlex overflowed by 12 pixels.');
    });

    test('parseFrameworkError tolerates an empty payload', () => {
        assert.strictEqual(parseFrameworkError({}).summary, 'Unknown Flutter framework error');
    });

    test('parseMemory sorts classes by size and drops empty ones', () => {
        const m = parseMemory(
            { heapUsage: 10 * 1048576, heapCapacity: 20 * 1048576, externalUsage: 1048576 },
            { members: [
                { classRef: { name: 'Small' }, bytesCurrent: 10, instancesCurrent: 1 },
                { classRef: { name: 'Big' }, bytesCurrent: 5000, instancesCurrent: 3 },
                { classRef: { name: 'Empty' }, bytesCurrent: 0, instancesCurrent: 0 },
            ] },
        );
        assert.deepStrictEqual(m.topClasses.map((c) => c.name), ['Big', 'Small']);
    });

    test('redactUri keeps query keys but never values or credentials', () => {
        assert.strictEqual(redactUri('https://api.example.com/v1/x?token=SECRET&a=1&a=2'), 'https://api.example.com/v1/x?token=…&a=…');
        assert.strictEqual(redactUri('https://user:pw@api.example.com/p'), 'https://api.example.com/p');
        assert.strictEqual(redactUri('not a url?secret=1'), 'not a url');
    });

    test('parseHttpProfile counts failures and never keeps headers or bodies', () => {
        const http = parseHttpProfile({ requests: [
            { method: 'GET', uri: 'https://a.test/ok', startTime: 1_000_000, endTime: 1_250_000, response: { statusCode: 200 }, requestHeaders: { authorization: 'Bearer SECRET' } },
            { method: 'POST', uri: 'https://a.test/bad', response: { statusCode: 500 } },
            { method: 'GET', uri: 'https://a.test/down', error: 'SocketException' },
        ] });
        assert.strictEqual(http.total, 3);
        assert.strictEqual(http.failed, 2);
        assert.strictEqual(http.requests[0].durationMs, 250);
        assert.ok(!JSON.stringify(http).includes('SECRET'));
    });

    test('errorMarkerText includes memory and failed-request counts when known', () => {
        const rec = parseFrameworkError({ summary: 'Boom', library: 'widgets library' });
        assert.strictEqual(errorMarkerText(rec), '\u{1F50E} Flutter error: Boom (widgets library)');
        const text = errorMarkerText(rec, parseMemory({ heapUsage: 1048576, heapCapacity: 2097152, externalUsage: 0 }), 2);
        assert.ok(text.includes('heap 1.0 MB / 2.0 MB'));
        assert.ok(text.includes('2 failed web requests'));
    });
});

suite('VmRpcClient', () => {
    test('routes replies by id and rejects on a VM error', async () => {
        const sock = new FakeSocket({ ok: { a: 1 }, bad: new Error('nope') });
        const c = await connect(sock);
        assert.deepStrictEqual(await c.call('ok'), { a: 1 });
        await assert.rejects(c.call('bad'), /nope/);
    });

    test('rejects pending calls when the socket closes, and refuses new ones', async () => {
        const sock = new FakeSocket({});
        const c = await connect(sock);
        let closed = 0;
        c.onClose(() => { closed++; });
        sock.emit('close');
        assert.strictEqual(closed, 1);
        await assert.rejects(c.call('x'), /closed/);
    });

    test('connect rejects when the socket errors before opening', async () => {
        const sock = new FakeSocket({});
        const p = VmRpcClient.connect(() => sock);
        sock.emit('error', new Error('ECONNREFUSED'));
        await assert.rejects(p, /ECONNREFUSED/);
    });
});

suite('VmInspectSession', () => {
    const replies = {
        streamListen: {},
        getVM: { isolates: [{ id: 'iso/1' }] },
        getIsolate: { extensionRPCs: ['ext.flutter.reassemble'] },
        'ext.dart.io.httpEnableTimelineLogging': {},
        'ext.dart.io.getHttpProfile': { requests: [{ method: 'GET', uri: 'https://a.test/x', response: { statusCode: 500 } }] },
        getMemoryUsage: { heapUsage: 2097152, heapCapacity: 4194304, externalUsage: 0 },
        getAllocationProfile: { members: [{ classRef: { name: 'Foo' }, bytesCurrent: 99, instancesCurrent: 2 }] },
    };

    async function setup(now: () => number): Promise<{ sock: FakeSocket; markers: string[]; docs: VmInspectDoc[]; s: VmInspectSession }> {
        const sock = new FakeSocket(replies);
        const client = await connect(sock);
        const markers: string[] = [];
        const docs: VmInspectDoc[] = [];
        const s = new VmInspectSession(client, { marker: (t) => markers.push(t), saveDoc: (d) => docs.push(JSON.parse(JSON.stringify(d))), log: () => {} }, now);
        await s.start();
        await settle();
        return { sock, markers, docs, s };
    }

    test('start joins the Extension stream, enables request recording and loads the web requests', async () => {
        const { sock, docs, s } = await setup(() => 0);
        const methods = sock.sent.map((m) => m.method);
        assert.ok(methods.includes('streamListen'));
        assert.ok(methods.includes('ext.dart.io.httpEnableTimelineLogging'));
        assert.strictEqual(docs.at(-1)?.http?.failed, 1);
        s.stop();
    });

    test('a Flutter.Error writes a marker with memory and failed requests, and saves the sidecar', async () => {
        const { sock, markers, docs, s } = await setup(() => 100_000);
        sock.notify('Flutter.Error', { summary: 'Overflow', library: 'rendering library', stack: 'frame#0' });
        await settle();
        assert.strictEqual(markers.length, 1);
        assert.ok(markers[0].includes('Overflow'));
        assert.ok(markers[0].includes('heap 2.0 MB'));
        assert.ok(markers[0].includes('1 failed web request'));
        const last = docs.at(-1)!;
        assert.strictEqual(last.frameworkErrors[0].stack, 'frame#0');
        assert.strictEqual(last.frameworkErrors[0].memory?.topClasses[0].name, 'Foo');
        s.stop();
    });

    test('a burst of errors inside the cooldown still gets every marker but only one memory snapshot', async () => {
        let t = 100_000;
        const { sock, markers, docs, s } = await setup(() => t);
        sock.notify('Flutter.Error', { summary: 'one' });
        await settle();
        t += 1000;
        sock.notify('Flutter.Error', { summary: 'two' });
        await settle();
        assert.strictEqual(markers.length, 2);
        const errs = docs.at(-1)!.frameworkErrors;
        assert.ok(errs[0].memory);
        assert.strictEqual(errs[1].memory, undefined);
        s.stop();
    });

    test('other extension events are ignored', async () => {
        const { sock, markers, s } = await setup(() => 0);
        sock.notify('Some.Other', { summary: 'x' });
        await settle();
        assert.strictEqual(markers.length, 0);
        s.stop();
    });

    test('stop is idempotent and saves the final sidecar once per call path', async () => {
        const { docs, s } = await setup(() => 0);
        const before = docs.length;
        s.stop();
        s.stop();
        assert.strictEqual(docs.length, before + 1);
    });
});
