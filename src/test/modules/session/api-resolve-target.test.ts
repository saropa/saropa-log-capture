/**
 * Tests for which capture session a public API call lands in (`resolveApiTarget`), and for the
 * standalone-session identity helpers that keep that session out of the debug-adapter paths.
 *
 * Runs standalone via `node --test out/test/modules/session/api-resolve-target.test.js`.
 */

import { test } from 'node:test';
import * as assert from 'assert';
import { resolveApiTarget, SessionLifecycleNotifier, type ApiResolveState } from '../../../modules/session/session-manager-api';
import {
    createStandaloneDebugSession, dapOwnerIds, isStandaloneSessionId,
} from '../../../modules/session/standalone-session';
import type { LogSession } from '../../../modules/capture/log-session';

const logA = { name: 'a' } as unknown as LogSession;
const logB = { name: 'b' } as unknown as LogSession;

/** Two captured sessions: owner `a` (with child alias `a-child`) and the newer owner `b`. */
function state(overrides: Partial<ApiResolveState> = {}): ApiResolveState {
    return {
        sessions: new Map([['a', logA], ['a-child', logA], ['b', logB]]),
        ownerSessionIds: new Set(['a', 'b']),
        mostRecentOwnerId: () => 'b',
        ...overrides,
    };
}

test('should use the explicit sessionId over the focused session', () => {
    const result = resolveApiTarget(state({ activeDebugSessionId: 'b' }), 'a');
    assert.strictEqual(result?.key, 'a');
    assert.strictEqual(result?.logSession, logA);
});

test('should report the owner id when a child alias is named or focused', () => {
    assert.strictEqual(resolveApiTarget(state(), 'a-child')?.key, 'a');
    assert.strictEqual(resolveApiTarget(state({ activeDebugSessionId: 'a-child' }))?.key, 'a');
});

test('should return nothing for an unknown explicit sessionId instead of falling back', () => {
    assert.strictEqual(resolveApiTarget(state({ activeDebugSessionId: 'a' }), 'nope'), undefined);
});

test('should use the focused captured session when no sessionId is given', () => {
    assert.strictEqual(resolveApiTarget(state({ activeDebugSessionId: 'a' }))?.logSession, logA);
});

test('should fall back to the most recent capture when focus is absent or uncaptured', () => {
    assert.strictEqual(resolveApiTarget(state())?.key, 'b');
    assert.strictEqual(resolveApiTarget(state({ activeDebugSessionId: 'uncaptured' }))?.key, 'b');
});

test('should return nothing when nothing is captured', () => {
    const empty = state({ sessions: new Map(), ownerSessionIds: new Set(), mostRecentOwnerId: () => null });
    assert.strictEqual(resolveApiTarget(empty), undefined);
});

test('should log, not throw, when a lifecycle listener fails', () => {
    const logged: string[] = [];
    const notifier = new SessionLifecycleNotifier((m) => { logged.push(m); });
    notifier.listener = { started: () => { throw new Error('boom'); }, ending: () => { /* unused */ } };
    notifier.notify('started', 'a', logA);
    assert.ok(logged[0].includes('boom'));
});

test('should announce every owner (not aliases) as ending', () => {
    const ended: string[] = [];
    const notifier = new SessionLifecycleNotifier(() => { /* unused */ });
    notifier.listener = { started: () => { /* unused */ }, ending: (id) => { ended.push(id); } };
    const s = state();
    notifier.notifyAllEnding(s.ownerSessionIds, s.sessions);
    assert.deepStrictEqual(ended, ['a', 'b']);
});

test('should mint unique standalone ids and exclude them from debug-adapter owners', () => {
    const folder = { uri: {}, name: 'w', index: 0 } as unknown as Parameters<typeof createStandaloneDebugSession>[0];
    const first = createStandaloneDebugSession(folder);
    const second = createStandaloneDebugSession(folder);
    assert.notStrictEqual(first.id, second.id);
    assert.ok(isStandaloneSessionId(first.id));
    assert.ok(!isStandaloneSessionId('a'));
    assert.deepStrictEqual([...dapOwnerIds(new Set(['a', first.id]))], ['a']);
});
