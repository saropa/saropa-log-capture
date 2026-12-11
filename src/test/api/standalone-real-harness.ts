/**
 * Harness for Extension Host tests that drive the public API's standalone capture against the
 * REAL session manager (real LogSession, real files on disk, real finalization). The fakes in
 * api-write-standalone.test.ts prove the queueing contract; this harness exists to prove the
 * races against the real start/stop pipeline, which the fakes cannot reproduce.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { createApi, type ApiHandle } from '../../api';
import { SessionManagerImpl } from '../../modules/session/session-manager';
import { _resetStartLocksForTests } from '../../modules/session/session-manager-internals';
import type { SaropaSessionEvent } from '../../api-types';

/** Everything one test needs; rebuilt per test so no state leaks between tests. */
export interface RealHarness {
    readonly manager: SessionManagerImpl;
    readonly handle: ApiHandle;
    /** Every line the manager wrote to its output channel. */
    readonly log: string[];
    /** Public onDidStartSession events, in order (gives each session's file). */
    readonly started: SaropaSessionEvent[];
    readonly ctx: vscode.ExtensionContext;
    /** Folder the standalone session uses (the only "open" workspace folder). */
    readonly folderA: vscode.WorkspaceFolder;
    /** A second folder, so a debug start there is NOT serialized with folder A's start lock. */
    readonly folderB: vscode.WorkspaceFolder;
    /** Called mid-start (initializeSession reads `context.extension`): the hook for races. */
    onStartInFlight?: () => void;
    /** Hold the standalone host's start until the returned function is called. */
    holdStandaloneStart(): () => void;
    dispose(): Promise<void>;
}

/** Synthetic debug session; the start pipeline needs only these fields. */
export function fakeDebugSession(id: string, folder: vscode.WorkspaceFolder): vscode.DebugSession {
    return {
        id, type: 'dart', name: id, workspaceFolder: folder,
        configuration: { type: 'dart', name: id, request: 'launch' },
        customRequest: () => Promise.reject(new Error('no adapter in tests')),
        getDebugProtocolBreakpoint: () => Promise.resolve(undefined),
    };
}

/** Poll until `cond` holds; fails the test with `what` instead of hanging it. */
export async function waitFor(cond: () => boolean, what: string, timeoutMs = 8000): Promise<void> {
    const end = Date.now() + timeoutMs;
    while (!cond()) {
        if (Date.now() > end) { throw new Error(`Timed out waiting for ${what}`); }
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
}

/** Read a finished log file as text. */
export function readLog(uri: vscode.Uri): string {
    return fs.readFileSync(uri.fsPath, 'utf-8');
}

/** File of the first started session whose id matches `test`. */
export function startedFile(h: RealHarness, test: (id: string) => boolean): vscode.Uri {
    const event = h.started.find((e) => test(e.debugSessionId));
    if (!event?.fileUri) { throw new Error('no matching session started (or it has no file)'); }
    return event.fileUri;
}

/**
 * Same bracket the extension's startDebugCapture puts around a debug start: queued API writes
 * wait for it, and once the debug session is captured the standalone session yields to it.
 * (Awaited here, fire-and-forget in production, so assertions see the settled state.)
 */
export async function startDebug(h: RealHarness, session: vscode.DebugSession): Promise<void> {
    h.handle.standalone.beginDebugStart();
    try {
        await h.manager.startSession(session, h.ctx);
        if (h.manager.hasSession(session.id)) { await h.handle.standalone.yieldToDebug(); }
    } finally {
        h.handle.standalone.endDebugStart();
    }
}

/** Temp folder as a workspace folder, so each test writes into its own throwaway reports dir. */
function tempFolder(name: string, index: number): vscode.WorkspaceFolder {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `saropa-standalone-${name}-`));
    return { uri: vscode.Uri.file(dir), name, index };
}

/**
 * Build the harness. The test host opens no folder, so `workspaceFolders` is overridden (the
 * standalone session refuses to open without one); `dispose` restores it.
 */
export function createRealHarness(): RealHarness {
    _resetStartLocksForTests();
    const log: string[] = [];
    const started: SaropaSessionEvent[] = [];
    const folderA = tempFolder('a', 0);
    const folderB = tempFolder('b', 1);
    const originalFolders = Object.getOwnPropertyDescriptor(vscode.workspace, 'workspaceFolders');
    Object.defineProperty(vscode.workspace, 'workspaceFolders', { configurable: true, get: () => [folderA] });
    const statusBar = { updateLineCount: () => {}, show: () => {}, hide: () => {}, setPaused: () => {}, updateWatchCounts: () => {} };
    const channel = { appendLine: (m: string) => { log.push(m); } };
    const manager = new SessionManagerImpl(statusBar as never, channel as never);
    const handle = createApi(manager);
    const startSub = handle.api.onDidStartSession((e) => started.push(e));
    // Memento answering "already checked" keeps the gitignore checker from touching anything.
    const memento = { get: () => true, update: () => Promise.resolve(), keys: () => [] };
    let gate: Promise<void> | undefined;
    const h: RealHarness = {
        manager, handle, log, started, folderA, folderB,
        ctx: {
            workspaceState: memento, globalState: memento,
            get extension() { h.onStartInFlight?.(); return { packageJSON: { version: '0.0.0-test' } }; },
        } as unknown as vscode.ExtensionContext,
        holdStandaloneStart: () => {
            let release: () => void = () => {};
            gate = new Promise<void>((resolve) => { release = resolve; });
            return () => release();
        },
        dispose: async () => {
            await manager.stopAll();
            startSub.dispose();
            handle.dispose();
            if (originalFolders) { Object.defineProperty(vscode.workspace, 'workspaceFolders', originalFolders); }
            // Best-effort: finalization's fire-and-forget scans may still be writing metadata into
            // the temp dir; a leftover temp folder must not fail the test.
            for (const f of [folderA, folderB]) {
                try { fs.rmSync(f.uri.fsPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* temp dir */ }
            }
        },
    };
    // Host mirrors the extension's: start = the real start pipeline, finish = the real stop.
    // The optional gate lets a test hold the standalone start open to stage a race.
    handle.standalone.setHost({
        start: async (s) => { if (gate) { await gate; } await manager.startSession(s, h.ctx); },
        finish: (s) => manager.stopSession(s),
    });
    return h;
}
