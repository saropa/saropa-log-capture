/**
 * Tests for the public API's write paths (`writeLine`, `writeLines`, `insertMarker`) and the
 * standalone (no debug session) capture behind them, driven through `createApi` with a fake
 * session manager so no real log file or debug session is needed.
 */

import * as assert from 'assert';
import * as vscode from 'vscode';
import { createApi, type ApiHandle } from '../../api';
import type { SessionManagerImpl } from '../../modules/session/session-manager';
import type { ApiLineOptions, ApiTarget } from '../../modules/session/session-manager-api';
import { getDefaultIntegrationRegistry } from '../../modules/integrations';

/** Records every manager call the API makes; `targets` decides where writes can resolve. */
function fakeManager() {
    const targets = new Map<string, ApiTarget>();
    const written: { key: string; text: string }[] = [];
    const discarded: string[] = [];
    const logged: string[] = [];
    let resolveCalls = 0;
    let defaultKey: string | undefined;
    const add = (key: string, isDefault = true): void => {
        targets.set(key, { key, logSession: {} as ApiTarget['logSession'] });
        if (isDefault) { defaultKey = key; }
    };
    const manager = {
        addLineListener: () => { /* unused */ }, removeLineListener: () => { /* unused */ },
        addSplitListener: () => { /* unused */ }, removeSplitListener: () => { /* unused */ },
        setSessionLifecycleListener: () => { /* unused */ },
        resolveApiTarget: (id?: string) => {
            resolveCalls++;
            const key = id ?? defaultKey;
            return key === undefined ? undefined : targets.get(key);
        },
        writeLineTo: (t: ApiTarget, text: string, _o: ApiLineOptions) => { written.push({ key: t.key, text }); return 'written'; },
        insertMarkerInto: (t: ApiTarget, text?: string, reserved?: string) => {
            written.push({ key: t.key, text: `marker:${text}` });
            return reserved ?? 'mk_direct';
        },
        getOwnedSession: (id: string) => targets.get(id)?.logSession,
        reserveMarkerId: () => 'mk_reserved',
        discardMarkerId: (id: string) => { discarded.push(id); },
        logToOutputChannel: (m: string) => { logged.push(m); },
    };
    return {
        manager: manager as unknown as SessionManagerImpl,
        add, written, discarded, logged,
        resolveCalls: () => resolveCalls,
    };
}

/** Let the standalone open() chain run to completion. */
const settle = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

suite('API writes and standalone capture', () => {
    let fake: ReturnType<typeof fakeManager>;
    let handle: ApiHandle;
    let originalFolders: PropertyDescriptor | undefined;

    /** The test host opens no folder, and a standalone session needs one. */
    setup(() => {
        originalFolders = Object.getOwnPropertyDescriptor(vscode.workspace, 'workspaceFolders');
        Object.defineProperty(vscode.workspace, 'workspaceFolders', {
            configurable: true,
            get: () => [{ uri: vscode.Uri.file('/saropa-test-workspace'), name: 'w', index: 0 }],
        });
        fake = fakeManager();
        handle = createApi(fake.manager);
    });

    teardown(() => {
        handle.dispose();
        if (originalFolders) { Object.defineProperty(vscode.workspace, 'workspaceFolders', originalFolders); }
    });

    /** Host whose start blocks until `open()` is called, then registers the session. */
    function deferredHost() {
        const starts: string[] = [];
        let release: (ok: boolean) => void = () => { /* set by start */ };
        handle.standalone.setHost({
            start: (session) => {
                starts.push(session.id);
                return new Promise<void>((resolve, reject) => {
                    release = (ok) => {
                        if (!ok) { reject(new Error('disk full')); return; }
                        fake.add(session.id);
                        resolve();
                    };
                });
            },
            finish: () => Promise.resolve(),
        });
        return { starts, open: (ok = true) => release(ok) };
    }

    test('should write into the resolved session and report written', () => {
        fake.add('debug-1');
        assert.strictEqual(handle.api.writeLine('a'), 'written');
        assert.deepStrictEqual(fake.written, [{ key: 'debug-1', text: 'a' }]);
    });

    test('should resolve the session once for a whole writeLines batch', () => {
        fake.add('debug-1');
        const before = fake.resolveCalls();
        assert.deepStrictEqual(handle.api.writeLines(['a', 'b', 'c']), ['written', 'written', 'written']);
        assert.strictEqual(fake.resolveCalls() - before, 1);
        assert.deepStrictEqual(fake.written.map((w) => w.text), ['a', 'b', 'c']);
    });

    test('should return an empty result for an empty writeLines batch', () => {
        fake.add('debug-1');
        assert.deepStrictEqual(handle.api.writeLines([]), []);
    });

    test('should write to the named session, and report noSession for an unknown id', () => {
        const host = deferredHost();
        fake.add('named', false);
        fake.add('focused');
        assert.strictEqual(handle.api.writeLine('x', { sessionId: 'named' }), 'written');
        assert.strictEqual(handle.api.writeLine('y', { sessionId: 'unknown' }), 'noSession');
        assert.strictEqual(handle.api.insertMarker('m', 'unknown'), undefined);
        assert.deepStrictEqual(fake.written, [{ key: 'named', text: 'x' }]);
        assert.strictEqual(host.starts.length, 0, 'an unknown id must not open a standalone session');
    });

    test('should report noSession when no lifecycle host is wired', () => {
        assert.strictEqual(handle.api.writeLine('a'), 'noSession');
        assert.strictEqual(handle.api.insertMarker('m'), undefined);
    });

    test('should open exactly one session for concurrent first writes and keep their order', async () => {
        const host = deferredHost();
        assert.strictEqual(handle.api.writeLine('1'), 'queued');
        assert.deepStrictEqual(handle.api.writeLines(['2', '3']), ['queued', 'queued']);
        assert.strictEqual(handle.api.insertMarker('mid'), 'mk_reserved');
        assert.strictEqual(handle.api.writeLine('4'), 'queued');
        await settle();
        assert.strictEqual(host.starts.length, 1);
        host.open();
        await settle();
        assert.deepStrictEqual(fake.written.map((w) => w.text), ['1', '2', '3', 'marker:mid', '4']);
        assert.ok(fake.written.every((w) => w.key === host.starts[0]));
        assert.strictEqual(handle.api.writeLine('5'), 'written');
        assert.strictEqual(host.starts.length, 1);
    });

    test('should keep queueing while opening even if the session is already resolvable', async () => {
        const host = deferredHost();
        handle.api.writeLine('first');
        await settle();
        fake.add('appeared-early');
        assert.strictEqual(handle.api.writeLine('second'), 'queued', 'must not overtake the queued line');
        host.open();
        await settle();
        assert.deepStrictEqual(fake.written.map((w) => w.text), ['first', 'second']);
    });

    test('should drop queued writes, discard markers, and retry later when the open fails', async () => {
        const host = deferredHost();
        handle.api.writeLine('lost');
        handle.api.insertMarker('lost marker');
        await settle();
        host.open(false);
        await settle();
        assert.strictEqual(fake.written.length, 0);
        assert.deepStrictEqual(fake.discarded, ['mk_reserved']);
        assert.ok(fake.logged.some((m) => m.includes('disk full')));
        assert.ok(fake.logged.some((m) => m.includes('Dropped 2')));
        assert.strictEqual(handle.api.writeLine('again'), 'queued');
        await settle();
        assert.strictEqual(host.starts.length, 2);
        host.open();
        await settle();
    });

    test('should send queued writes to a debug capture that was starting, without a standalone one', async () => {
        const host = deferredHost();
        handle.standalone.beginDebugStart();
        handle.api.writeLine('during start');
        await settle();
        fake.add('debug-1');
        handle.standalone.endDebugStart();
        await settle();
        assert.strictEqual(host.starts.length, 0);
        assert.deepStrictEqual(fake.written, [{ key: 'debug-1', text: 'during start' }]);
    });

    test('should stop the open standalone session once, and report false when none is open', async () => {
        const host = deferredHost();
        assert.strictEqual(await handle.standalone.stop(), false);
        handle.api.writeLine('a');
        await settle();
        host.open();
        await settle();
        assert.strictEqual(await handle.standalone.stop(), true);
        assert.strictEqual(await handle.standalone.stop(), false);
    });

    test('should give a duplicate provider id a disposable that leaves the original registered', () => {
        const registry = getDefaultIntegrationRegistry();
        const original = { id: 'saropa-test-dup', isEnabled: () => false };
        const duplicate = { id: 'saropa-test-dup', isEnabled: () => false };
        const first = handle.api.registerIntegrationProvider(original);
        try {
            handle.api.registerIntegrationProvider(duplicate).dispose();
            assert.ok(registry.isRegistered(original));
            assert.ok(!registry.isRegistered(duplicate));
            assert.ok(fake.logged.some((m) => m.includes('saropa-test-dup')));
        } finally {
            first.dispose();
        }
        assert.ok(!registry.isRegistered(original));
    });
});
