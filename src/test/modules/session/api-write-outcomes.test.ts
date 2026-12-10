/**
 * Tests for the outcome `processApiWriteLine` reports back to the public `writeLine`, its
 * diagnostic trace, and the caller-supplied source location it forwards.
 *
 * Runs standalone via `node --test out/test/modules/session/api-write-outcomes.test.js`.
 */

import { test } from 'node:test';
import * as assert from 'assert';
import {
    processApiWriteLine, type OutputEventTarget, type WriteLineDeps, type WriteLineInput,
} from '../../../modules/session/session-manager-events';
import { FloodGuard } from '../../../modules/capture/flood-guard';
import { SpamSuppressor } from '../../../modules/capture/spam-suppressor';
import { parseExclusionPattern } from '../../../modules/features/exclusion-matcher';
import type { LineData } from '../../../modules/session/session-event-bus';
import type { LogSession } from '../../../modules/capture/log-session';

/** Synchronous session stand-in in a chosen state; records what was appended. */
function fakeSession(state: 'recording' | 'paused' | 'stopped' = 'recording') {
    const written: { text: string; sourceLocation?: unknown }[] = [];
    const session = {
        written,
        state,
        lineCount: 0,
        fileUri: { fsPath: '/mock/session.log' },
        appendLine(
            text: string, _category: string, _timestamp: Date,
            options?: { sourceLocation?: unknown; onWritten?: (p: { partNumber: number; before: number; after: number }) => void },
        ) {
            written.push({ text, sourceLocation: options?.sourceLocation });
            session.lineCount++;
            options?.onWritten?.({ partNumber: 0, before: session.lineCount - 1, after: session.lineCount });
        },
    };
    return session;
}

/** Fresh guards per test so flood/spam state never leaks between cases. */
function deps(overrides: Partial<WriteLineDeps> = {}): WriteLineDeps {
    return {
        config: { enabled: true }, exclusionRules: [],
        floodGuard: new FloodGuard(), spamSuppressor: new SpamSuppressor(), ...overrides,
    };
}

function target() {
    const broadcasts: Omit<LineData, 'watchHits'>[] = [];
    const out: OutputEventTarget = {
        counters: { categoryCounts: {}, floodSuppressedTotal: 0 },
        broadcastLine: (data) => { broadcasts.push(data); },
    };
    return { out, broadcasts };
}

function input(session: unknown, text: string, extra: Partial<WriteLineInput> = {}): WriteLineInput {
    return { session: session as LogSession, text, category: 'console', timestamp: new Date(), ...extra };
}

test('should report written for an accepted line, including a blank one', () => {
    const session = fakeSession();
    assert.strictEqual(processApiWriteLine(deps(), target().out, input(session, 'hello')), 'written');
    assert.strictEqual(processApiWriteLine(deps(), target().out, input(session, '')), 'written');
    assert.strictEqual(session.written.length, 2);
});

test('should report disabled and write nothing when capture is off', () => {
    const session = fakeSession();
    const result = processApiWriteLine(deps({ config: { enabled: false } }), target().out, input(session, 'x'));
    assert.strictEqual(result, 'disabled');
    assert.strictEqual(session.written.length, 0);
});

test('should report paused for a paused session and noSession for a stopped one', () => {
    const paused = fakeSession('paused');
    const stopped = fakeSession('stopped');
    assert.strictEqual(processApiWriteLine(deps(), target().out, input(paused, 'x')), 'paused');
    assert.strictEqual(processApiWriteLine(deps(), target().out, input(stopped, 'x')), 'noSession');
    assert.strictEqual(paused.written.length + stopped.written.length, 0);
});

test('should report excluded when an exclusion rule matches', () => {
    const rule = parseExclusionPattern('secret');
    assert.ok(rule);
    const result = processApiWriteLine(deps({ exclusionRules: [rule] }), target().out, input(fakeSession(), 'a secret'));
    assert.strictEqual(result, 'excluded');
});

test('should report floodSuppressed once identical lines exceed the flood threshold', () => {
    const shared = deps();
    const session = fakeSession();
    const results: string[] = [];
    // FloodGuard lets 100 identical messages through per window; the 101st is dropped.
    for (let i = 0; i < 101; i++) { results.push(processApiWriteLine(shared, target().out, input(session, 'same'))); }
    assert.strictEqual(results[99], 'written');
    assert.strictEqual(results[100], 'floodSuppressed');
});

test('should report spamSuppressed for a known spam pattern', () => {
    const line = 'E/BLASTBufferQueue: acquireNextBufferLocked failed';
    assert.strictEqual(processApiWriteLine(deps(), target().out, input(fakeSession(), line)), 'spamSuppressed');
});

test('should report written when at least one line of a multi-line text is accepted', () => {
    const rule = parseExclusionPattern('secret');
    assert.ok(rule);
    const session = fakeSession();
    const result = processApiWriteLine(deps({ exclusionRules: [rule] }), target().out, input(session, 'secret\nvisible'));
    assert.strictEqual(result, 'written');
    assert.deepStrictEqual(session.written.map((w) => w.text), ['visible']);
});

test('should trace the outcome only when diagnosticCapture is on', () => {
    const traced: string[] = [];
    const outputChannel = { appendLine: (m: string) => { traced.push(m); } };
    processApiWriteLine(deps({ outputChannel }), target().out, input(fakeSession(), 'quiet'));
    assert.strictEqual(traced.length, 0);
    const on = deps({ outputChannel, config: { enabled: true, diagnosticCapture: true } });
    processApiWriteLine(on, target().out, input(fakeSession('paused'), 'loud'));
    assert.strictEqual(traced.length, 1);
    assert.ok(traced[0].includes('paused') && traced[0].includes('loud'), traced[0]);
});

test('should forward a caller-supplied source location to the file and the viewer', () => {
    const session = fakeSession();
    const t = target();
    const sourceLocation = { path: '/src/a.ts', line: 7, column: 3 };
    processApiWriteLine(deps(), t.out, input(session, 'with source', { sourceLocation }));
    assert.deepStrictEqual(session.written[0].sourceLocation, sourceLocation);
    const data = t.broadcasts[0] as unknown as Record<string, unknown>;
    assert.strictEqual(data.sourcePath, '/src/a.ts');
    assert.strictEqual(data.sourceLine, 7);
    assert.strictEqual(data.sourceColumn, 3);
    assert.strictEqual(data.linkSource, true);
});

test('should not request a viewer link when the location has no line', () => {
    const t = target();
    processApiWriteLine(deps(), t.out, input(fakeSession(), 'path only', { sourceLocation: { path: '/src/a.ts' } }));
    assert.strictEqual((t.broadcasts[0] as unknown as Record<string, unknown>).linkSource, undefined);
});
