/**
 * Tests for `DailySummaryCache`: per-date promise reuse, and invalidation by reports-folder file
 * events and settings changes. The VS Code watcher APIs are stubbed so events can be fired
 * deterministically; the reports folder does not exist, so each build resolves to `undefined` and
 * promise identity is what shows whether the cache was used.
 */

import * as assert from 'assert';
import * as vscode from 'vscode';
import { DailySummaryCache } from '../../api-daily-summary';

const day = '2026-01-15';

suite('DailySummaryCache', () => {
    const originals = new Map<string, PropertyDescriptor | undefined>();
    let fileEvents: (() => void)[] = [];
    let configEvents: ((e: vscode.ConfigurationChangeEvent) => void)[] = [];
    let watchersCreated = 0;
    let cache: DailySummaryCache;

    /** Replace one `vscode.workspace` member, remembering the original for teardown. */
    function stub(name: string, value: unknown): void {
        originals.set(name, Object.getOwnPropertyDescriptor(vscode.workspace, name));
        Object.defineProperty(vscode.workspace, name, { configurable: true, get: () => value });
    }

    setup(() => {
        fileEvents = [];
        configEvents = [];
        watchersCreated = 0;
        const none = { dispose: () => { /* nothing to release */ } };
        const subscribe = (listener: () => void) => { fileEvents.push(listener); return none; };
        stub('workspaceFolders', [{ uri: vscode.Uri.file('/saropa-test-no-such-dir'), name: 'w', index: 0 }]);
        stub('createFileSystemWatcher', () => {
            watchersCreated++;
            return { ...none, onDidCreate: subscribe, onDidChange: subscribe, onDidDelete: subscribe };
        });
        stub('onDidChangeWorkspaceFolders', () => none);
        stub('onDidChangeConfiguration', (l: (e: vscode.ConfigurationChangeEvent) => void) => { configEvents.push(l); return none; });
        cache = new DailySummaryCache();
    });

    teardown(() => {
        cache.dispose();
        for (const [name, descriptor] of originals) {
            if (descriptor) { Object.defineProperty(vscode.workspace, name, descriptor); }
        }
        originals.clear();
    });

    test('should share one build between calls for the same date', async () => {
        const first = cache.get(day);
        assert.strictEqual(cache.get(day), first);
        assert.notStrictEqual(cache.get('2026-01-16'), first);
        assert.strictEqual(watchersCreated, 1);
        assert.strictEqual(await first, undefined);
    });

    test('should answer a malformed date without starting watchers', async () => {
        assert.strictEqual(await cache.get('yesterday'), undefined);
        assert.strictEqual(watchersCreated, 0);
    });

    test('should rebuild after a file event in a reports folder', () => {
        const first = cache.get(day);
        assert.strictEqual(fileEvents.length, 3);
        fileEvents[0]();
        assert.notStrictEqual(cache.get(day), first);
    });

    test('should rebuild only after a settings change that affects the extension', () => {
        const first = cache.get(day);
        configEvents[0]({ affectsConfiguration: () => false });
        assert.strictEqual(cache.get(day), first);
        configEvents[0]({ affectsConfiguration: (section: string) => section === 'saropaCapture' });
        assert.notStrictEqual(cache.get(day), first);
        assert.strictEqual(watchersCreated, 2);
    });
});
