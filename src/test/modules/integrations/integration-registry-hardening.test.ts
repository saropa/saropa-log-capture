/**
 * Tests that a misbehaving integration provider cannot stop capture start or finalization, and
 * for async `isEnabled`, array meta payloads, and async meta surviving a log split.
 */

import * as assert from 'assert';
import * as vscode from 'vscode';
import { IntegrationRegistry } from '../../../modules/integrations/registry';
import type { IntegrationProvider, IntegrationEndContext } from '../../../modules/integrations/types';
import type { SessionMetadataStore } from '../../../modules/session/session-metadata';
import type { LogSession } from '../../../modules/capture/log-session';

/** Let async provider chains run to completion. */
const settle = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

/** End context (a superset of the start context) that records output-channel lines. */
function context(logPath = '/logs/a.log') {
    const logged: string[] = [];
    const ctx = {
        outputChannel: { appendLine: (m: string) => { logged.push(m); } },
        logUri: vscode.Uri.file(logPath),
        logDirUri: vscode.Uri.file('/logs'),
        sessionStartTime: 1,
        sessionEndTime: 2,
    } as unknown as IntegrationEndContext;
    return { ctx, logged };
}

/** Metadata store that keeps the saved object in memory. */
function memoryStore() {
    const saved: { integrations?: Record<string, Record<string, unknown>> }[] = [];
    const store = {
        loadMetadata: () => Promise.resolve({}),
        saveMetadata: (_uri: vscode.Uri, meta: object) => { saved.push(meta); return Promise.resolve(); },
    } as unknown as SessionMetadataStore;
    return { store, saved };
}

/** Log session stand-in whose file can be swapped, as a split does. */
function splittableSession(path: string) {
    const headers: string[] = [];
    const session = {
        fileUri: vscode.Uri.file(path),
        appendHeaderLines: (lines: string[]) => { headers.push(...lines); },
    };
    return { session, headers };
}

/** A well-behaved provider contributing one meta payload at session end. */
function endProvider(id: string, payload: unknown): IntegrationProvider {
    return { id, isEnabled: () => true, onSessionEnd: () => Promise.resolve([{ kind: 'meta', key: id, payload }]) };
}

suite('IntegrationRegistry hardening', () => {
    test('should refuse a duplicate id and keep the original', () => {
        const registry = new IntegrationRegistry();
        const original: IntegrationProvider = { id: 'p', isEnabled: () => true };
        const duplicate: IntegrationProvider = { id: 'p', isEnabled: () => true };
        assert.strictEqual(registry.register(original), true);
        assert.strictEqual(registry.register(duplicate), false);
        assert.ok(registry.isRegistered(original));
        assert.ok(!registry.isRegistered(duplicate));
    });

    test('should skip a provider whose isEnabled throws and keep later headers', () => {
        const registry = new IntegrationRegistry();
        registry.register({ id: 'bad', isEnabled: () => { throw new Error('nope'); }, onSessionStartSync: () => [] });
        registry.register({ id: 'good', isEnabled: () => true, onSessionStartSync: () => [{ kind: 'header', lines: ['ok'] }] });
        const { ctx, logged } = context();
        assert.deepStrictEqual(registry.getHeaderContributions(ctx), { lines: ['ok'], contributorIds: ['good'] });
        assert.ok(logged.some((m) => m.includes('bad') && m.includes('nope')));
    });

    test('should finish session end despite throwing and rejecting providers', async () => {
        const registry = new IntegrationRegistry();
        registry.register({ id: 'throwsEnabled', isEnabled: () => { throw new Error('e1'); }, onSessionEnd: () => Promise.resolve([]) });
        registry.register({ id: 'rejectsEnabled', isEnabled: () => Promise.reject(new Error('e2')), onSessionEnd: () => Promise.resolve([]) });
        registry.register({ id: 'throwsEnd', isEnabled: () => true, onSessionEnd: () => { throw new Error('e3'); } });
        registry.register({ id: 'rejectsEnd', isEnabled: () => true, onSessionEnd: () => Promise.reject(new Error('e4')) });
        registry.register(endProvider('good', { n: 1 }));
        const { ctx, logged } = context();
        const { store, saved } = memoryStore();
        const result = await registry.runOnSessionEnd(ctx, store);
        assert.deepStrictEqual(result.contributorIds, ['good']);
        assert.strictEqual(saved[0].integrations?.good.n, 1);
        for (const msg of ['e1', 'e2', 'e3', 'e4']) { assert.ok(logged.some((m) => m.includes(msg)), msg); }
    });

    test('should store an array payload under value instead of index keys', async () => {
        const registry = new IntegrationRegistry();
        registry.register(endProvider('list', ['a', 'b']));
        const { store, saved } = memoryStore();
        await registry.runOnSessionEnd(context().ctx, store);
        const entry = saved[0].integrations!.list;
        assert.deepStrictEqual(entry.value, ['a', 'b']);
        assert.strictEqual(entry['0'], undefined);
        assert.strictEqual(entry.capturedAt, 2);
    });

    test('should append headers after start for a provider with async isEnabled', async () => {
        const registry = new IntegrationRegistry();
        registry.register({
            id: 'later', isEnabled: () => Promise.resolve(true),
            onSessionStartSync: () => [{ kind: 'header', lines: ['late header'] }],
        });
        const { ctx } = context();
        assert.deepStrictEqual(registry.getHeaderContributions(ctx).lines, []);
        const { session, headers } = splittableSession('/logs/a.log');
        registry.runOnSessionStartAsync(ctx, { logSession: session as unknown as LogSession, pendingAsyncMeta: [] });
        await settle();
        assert.deepStrictEqual(headers, ['late header']);
    });

    test('should start streaming once an async isEnabled resolves true', async () => {
        const registry = new IntegrationRegistry();
        let started = 0;
        registry.register({ id: 's', isEnabled: () => Promise.resolve(true), onSessionStartStreaming: () => { started++; } });
        registry.runOnSessionStartStreaming(context().ctx, { writeLine: () => { /* unused */ } });
        await settle();
        assert.strictEqual(started, 1);
    });

    test('should survive a rejecting start hook and keep async meta across a log split', async () => {
        const registry = new IntegrationRegistry();
        registry.register({ id: 'broken', isEnabled: () => true, onSessionStartAsync: () => Promise.reject(new Error('start')) });
        registry.register({
            id: 'async', isEnabled: () => true,
            onSessionStartAsync: () => Promise.resolve([{ kind: 'meta', key: 'async', payload: { kept: true } }]),
        });
        const { session } = splittableSession('/logs/a.log');
        registry.runOnSessionStartAsync(context().ctx, { logSession: session as unknown as LogSession, pendingAsyncMeta: [] });
        await settle();
        // A split moves the live session to a new part file before it ends.
        session.fileUri = vscode.Uri.file('/logs/a_001.log');
        const { store, saved } = memoryStore();
        await registry.runOnSessionEnd(context('/logs/a_001.log').ctx, store);
        assert.strictEqual(saved[0].integrations?.async.kept, true);
    });
});
