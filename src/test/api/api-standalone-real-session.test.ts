/**
 * Extension Host tests for the public API's standalone (no debug session) capture against the
 * REAL session manager: a real log file is created by writeLine, and the races that the
 * fake-manager tests cannot reproduce are staged against the real start/stop pipeline.
 */

import * as assert from 'assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { isStandaloneSessionId } from '../../modules/session/standalone-session';
import { getDefaultIntegrationRegistry } from '../../modules/integrations';
import type { IntegrationProvider } from '../../modules/integrations/types';
import {
    createRealHarness, fakeDebugSession, readLog, startDebug, startedFile, waitFor, type RealHarness,
} from './standalone-real-harness';

/** One macrotask: lets open() get past its debug-start wait and into the (held) host start. */
const tick = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

/** Settings these tests rely on; restored afterwards (undefined = back to the default). */
const settings: Record<string, unknown> = {
    // The source-location assertion needs the [file:line:col] prefix in the file.
    includeSourceLocation: true,
    // No summary toast / auto-open per finalized session.
    afterCaptureAction: 'nothing',
    // Organizing would move another test session's file into a date folder mid-test.
    organizeFolders: false,
};

suite('API standalone capture with the real session manager', function () {
    this.timeout(30000);
    let h: RealHarness;

    suiteSetup(async () => {
        const cfg = vscode.workspace.getConfiguration('saropaCapture');
        for (const [key, value] of Object.entries(settings)) { await cfg.update(key, value, vscode.ConfigurationTarget.Global); }
    });

    suiteTeardown(async () => {
        const cfg = vscode.workspace.getConfiguration('saropaCapture');
        for (const key of Object.keys(settings)) { await cfg.update(key, undefined, vscode.ConfigurationTarget.Global); }
    });

    setup(() => { h = createRealHarness(); });
    teardown(async () => { await h.dispose(); });

    /** Open the standalone session with one write and wait until its queue has drained. */
    async function openStandalone(firstLine: string): Promise<void> {
        assert.strictEqual(h.handle.api.writeLine(firstLine), 'queued');
        await waitFor(() => !h.handle.standalone.isOpening && !!h.manager.getStandaloneEntry(), 'standalone open');
    }

    test('should create a real log file from writeLine with no debug session, including the source location', async () => {
        const sourcePath = path.join(h.folderA.uri.fsPath, 'lib', 'main.dart');
        assert.strictEqual(h.handle.api.writeLine('hello api', { sourcePath, sourceLine: 42, sourceColumn: 7 }), 'queued');
        await waitFor(() => !h.handle.standalone.isOpening && !!h.manager.getStandaloneEntry(), 'standalone open');
        assert.strictEqual(h.handle.api.writeLine('second line'), 'written');
        assert.strictEqual(await h.handle.standalone.stop(), true);
        const text = readLog(startedFile(h, isStandaloneSessionId));
        assert.ok(text.includes('saropa-api'), 'header records the standalone adapter type');
        assert.ok(text.includes('[console] [main.dart:42:7] hello api'), text);
        assert.ok(text.indexOf('hello api') < text.indexOf('second line'), 'call order kept');
    });

    test('should hand queued writes to a debug capture that finished starting while the standalone was opening', async () => {
        const release = h.holdStandaloneStart();
        assert.strictEqual(h.handle.api.writeLine('during open'), 'queued');
        await tick();
        // Folder B: not serialized with folder A's start lock, so the debug start can win.
        await startDebug(h, fakeDebugSession('debug-b', h.folderB));
        release();
        await waitFor(() => !h.handle.standalone.isOpening, 'open to finish');
        assert.strictEqual(h.manager.getStandaloneEntry(), undefined, 'standalone must close once a debug capture exists');
        assert.strictEqual(h.handle.api.writeLine('after open'), 'written');
        const debugFile = h.manager.getOwnedSession('debug-b')!.fileUri;
        await h.manager.stopAll();
        const debugText = readLog(debugFile);
        assert.ok(debugText.includes('during open') && debugText.includes('after open'), debugText);
        assert.ok(!readLog(startedFile(h, isStandaloneSessionId)).includes('during open'));
    });

    test('should close the session when Stop is pressed while it is still opening', async () => {
        const release = h.holdStandaloneStart();
        h.handle.api.writeLine('before stop');
        await tick();
        const stopping = h.handle.standalone.stop();
        release();
        assert.strictEqual(await stopping, true);
        assert.strictEqual(h.manager.getStandaloneEntry(), undefined);
        assert.ok(readLog(startedFile(h, isStandaloneSessionId)).includes('before stop'), 'accepted writes still land');
    });

    test('should not leave a session open when stop-all runs while its file is being created', async () => {
        // stopAll is what the capture switch (and deactivate) runs; firing it mid-start used to
        // miss the not-yet-published session, leaving a log open with capture off.
        let fired = false;
        h.onStartInFlight = () => { if (!fired) { fired = true; void h.manager.stopAll(); } };
        h.handle.api.writeLine('lost');
        await waitFor(() => !h.handle.standalone.isOpening, 'open to finish');
        assert.ok(fired);
        assert.strictEqual(h.manager.getStandaloneEntry(), undefined);
        assert.ok(h.log.some((m) => m.includes('Session start reverted')), h.log.join('\n'));
        assert.ok(h.log.some((m) => m.includes('Dropped 1 queued')));
    });

    test('should drop queued writes and report disabled when the capture switch goes off during open', async () => {
        const cfg = vscode.workspace.getConfiguration('saropaCapture');
        const release = h.holdStandaloneStart();
        h.handle.api.writeLine('queued then off');
        await tick();
        await cfg.update('enabled', false, vscode.ConfigurationTarget.Global);
        try {
            release();
            await waitFor(() => !h.handle.standalone.isOpening, 'open to finish');
            assert.strictEqual(h.manager.getStandaloneEntry(), undefined);
            assert.ok(h.log.some((m) => m.includes('Dropped 1 queued')));
            assert.strictEqual(h.handle.api.writeLine('while off'), 'disabled');
        } finally {
            await cfg.update('enabled', undefined, vscode.ConfigurationTarget.Global);
        }
    });

    test('should give a late-starting Dart session its own file, not the API log', async () => {
        await openStandalone('api line');
        const buffered: string[] = [];
        h.manager.setOnOutputBufferedWithNoSession((id) => buffered.push(id));
        // Debug output for a session capture never saw start must buffer, not land in the API log.
        h.manager.onOutputEvent('dart-vm', { output: 'from dart\n', category: 'stdout' });
        assert.deepStrictEqual(buffered, ['dart-vm']);
        // Same folder, seconds after the standalone start: must not alias onto the API's session.
        await startDebug(h, fakeDebugSession('dart-vm', h.folderA));
        assert.strictEqual(h.manager.getStandaloneEntry(), undefined, 'standalone yields to the debug capture');
        assert.strictEqual(h.handle.api.writeLine('api after dart'), 'written');
        const dartFile = h.manager.getOwnedSession('dart-vm')!.fileUri;
        await h.manager.stopAll();
        const apiFile = startedFile(h, isStandaloneSessionId);
        assert.notStrictEqual(dartFile.fsPath, apiFile.fsPath);
        const dartText = readLog(dartFile);
        assert.ok(dartText.includes('from dart') && dartText.includes('api after dart'), dartText);
        assert.ok(readLog(apiFile).includes('api line') && !readLog(apiFile).includes('from dart'));
    });

    test('should send default API writes to the newest of two debug captures, and named writes to their session', async () => {
        await startDebug(h, fakeDebugSession('debug-a', h.folderA));
        // Distinct creation times so "newest" is deterministic.
        await new Promise((resolve) => setTimeout(resolve, 20));
        await startDebug(h, fakeDebugSession('debug-b', h.folderB));
        assert.strictEqual(h.handle.api.getSessionInfo()?.debugSessionId, 'debug-b');
        // Distinctive tokens so a header line can never produce a false match.
        assert.strictEqual(h.handle.api.writeLine('LINE_FOR_DEFAULT'), 'written');
        assert.strictEqual(h.handle.api.writeLine('LINE_FOR_A', { sessionId: 'debug-a' }), 'written');
        const fileA = h.manager.getOwnedSession('debug-a')!.fileUri;
        const fileB = h.manager.getOwnedSession('debug-b')!.fileUri;
        await h.manager.stopAll();
        assert.ok(readLog(fileB).includes('LINE_FOR_DEFAULT') && !readLog(fileB).includes('LINE_FOR_A'));
        assert.ok(readLog(fileA).includes('LINE_FOR_A') && !readLog(fileA).includes('LINE_FOR_DEFAULT'));
        assert.ok(!h.started.some((e) => isStandaloneSessionId(e.debugSessionId)), 'no standalone session opened');
    });

    test('should run providers\' onSessionEnd for standalone and debug sessions on stop-all', async () => {
        const ended: string[] = [];
        const provider: IntegrationProvider = {
            id: 'saropa-test-end-probe',
            isEnabled: () => true,
            onSessionEnd: (c) => {
                ended.push(c.logUri.fsPath);
                return Promise.resolve([{ kind: 'sidecar', filename: `${c.baseFileName}.probe.txt`, content: 'probe' }]);
            },
        };
        getDefaultIntegrationRegistry().register(provider);
        try {
            await openStandalone('standalone line');
            await h.manager.stopAll();
            await startDebug(h, fakeDebugSession('debug-a', h.folderA));
            await startDebug(h, fakeDebugSession('debug-b', h.folderB));
            await h.manager.stopAll();
        } finally {
            getDefaultIntegrationRegistry().unregister(provider.id);
        }
        assert.strictEqual(ended.length, 3, 'one onSessionEnd per finalized session');
        for (const logPath of ended) {
            const sidecar = logPath.replace(/\.log$/i, '.probe.txt');
            assert.ok(fs.existsSync(sidecar), `sidecar written next to ${logPath}`);
        }
    });
});
