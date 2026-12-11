/**
 * Tests for stopAllSessions: stop-all (capture switch off, deactivate) must run the FULL
 * per-owner finalization, one owner at a time, and still close every file when one fails.
 */

import * as assert from 'assert';
import { stopAllSessions, type StopAllDeps } from '../../../modules/session/session-manager-actions';
import { EarlyOutputBuffer } from '../../../modules/session/session-event-bus';
import type { LogSession } from '../../../modules/capture/log-session';

/** LogSession stand-in that only records stop(). */
function fakeLog(name: string, stops: string[]): LogSession {
    return { stop: () => { stops.push(name); return Promise.resolve(); } } as unknown as LogSession;
}

/** Deps over real maps; `finalize` decides what one owner's finalization does. */
function makeDeps(finalize: (id: string, deps: StopAllDeps) => Promise<void>): StopAllDeps & { logged: string[] } {
    const logged: string[] = [];
    const deps: StopAllDeps & { logged: string[] } = {
        sessions: new Map(), ownerSessionIds: new Set(), ownerSessionCreatedAt: new Map(),
        childToParentId: new Map(), bufferingLoggedFor: new Set(), earlyBuffer: new EarlyOutputBuffer(),
        clearBufferTimeoutState: () => { /* nothing to clear in tests */ },
        finalizeOwner: (id) => finalize(id, deps),
        logToOutputChannel: (m) => { logged.push(m); },
        logged,
    };
    return deps;
}

suite('stopAllSessions', () => {
    test('should finalize every owner one at a time and close leftover aliases', async () => {
        const stops: string[] = [];
        const order: string[] = [];
        let running = 0;
        const deps = makeDeps(async (id, d) => {
            running++;
            assert.strictEqual(running, 1, 'finalizations must not overlap');
            order.push(id);
            await new Promise((resolve) => setTimeout(resolve, 5));
            // Like stopSessionImpl: the owner leaves the maps.
            d.sessions.delete(id);
            d.ownerSessionIds.delete(id);
            running--;
        });
        const parent = fakeLog('parent', stops);
        deps.sessions.set('parent', parent).set('child', parent).set('other', fakeLog('other', stops));
        deps.ownerSessionIds.add('parent').add('other');
        await stopAllSessions(deps);
        assert.deepStrictEqual(order, ['parent', 'other']);
        // The child alias shares the parent's instance; it is closed once (stop is idempotent anyway).
        assert.deepStrictEqual(stops, ['parent']);
        assert.strictEqual(deps.sessions.size, 0);
        assert.strictEqual(deps.ownerSessionIds.size, 0);
    });

    test('should log a failed finalization, continue with the rest, and still close its file', async () => {
        const stops: string[] = [];
        const finalized: string[] = [];
        const deps = makeDeps((id, d) => {
            if (id === 'bad') { return Promise.reject(new Error('provider hung up')); }
            finalized.push(id);
            d.sessions.delete(id);
            d.ownerSessionIds.delete(id);
            return Promise.resolve();
        });
        deps.sessions.set('bad', fakeLog('bad', stops)).set('good', fakeLog('good', stops));
        deps.ownerSessionIds.add('bad').add('good');
        await stopAllSessions(deps);
        assert.deepStrictEqual(finalized, ['good']);
        assert.deepStrictEqual(stops, ['bad']);
        assert.ok(deps.logged.some((m) => m.includes('bad') && m.includes('provider hung up')));
    });

    test('should do nothing harmful with no sessions', async () => {
        const deps = makeDeps(() => Promise.reject(new Error('must not be called')));
        await stopAllSessions(deps);
        assert.strictEqual(deps.logged.length, 0);
    });
});
