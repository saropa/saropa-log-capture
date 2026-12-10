/**
 * Fault-isolation and payload helpers for IntegrationRegistry. Split out of registry.ts to keep
 * it under the file-length limit, and because every helper here exists for the same reason:
 * a third-party provider registered through the public API must never be able to stop capture
 * start or session finalization, no matter how it misbehaves (sync throw, rejection, odd payload).
 */

import type { IntegrationProvider, IntegrationContext, Contribution, MetaContribution } from './types';

/** Format an unknown thrown value for the output channel. */
export function errorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

/** Result of calling a provider's isEnabled once: the raw answer, or `undefined` when it threw. */
export interface EnabledProbe {
    /** True when isEnabled returned a promise (the sync header path cannot wait for it). */
    readonly isAsync: boolean;
    /** The answer when it was synchronous (false after a throw); undefined when async. */
    readonly syncValue?: boolean;
    /** Settles to the answer; never rejects (a rejection is logged and treated as disabled). */
    readonly enabled: Promise<boolean>;
}

/**
 * Call `p.isEnabled` exactly once and wrap the answer so callers never see a throw or rejection.
 *
 * Why not `Promise.resolve(p.isEnabled(ctx))`: the call itself runs synchronously BEFORE
 * Promise.resolve gets the value, so a provider whose isEnabled throws synchronously escaped into
 * the caller — the session-start and finalize paths — and aborted them. Catching here, and
 * logging, keeps one bad provider from costing the user their capture.
 */
export function probeEnabled(p: IntegrationProvider, context: IntegrationContext): EnabledProbe {
    let raw: boolean | Promise<boolean>;
    try {
        raw = p.isEnabled(context);
    } catch (err) {
        context.outputChannel.appendLine(`[${p.id}] isEnabled failed: ${errorMessage(err)}`);
        return { isAsync: false, syncValue: false, enabled: Promise.resolve(false) };
    }
    if (typeof raw === 'boolean') { return { isAsync: false, syncValue: raw, enabled: Promise.resolve(raw) }; }
    // Anything non-boolean is treated as a thenable; a non-thenable truthy value resolves as-is
    // and is coerced, so a provider returning e.g. `1` still behaves predictably.
    const enabled = Promise.resolve(raw).then(Boolean, (err: unknown) => {
        context.outputChannel.appendLine(`[${p.id}] isEnabled failed: ${errorMessage(err)}`);
        return false;
    });
    return { isAsync: true, enabled };
}

/**
 * Run a provider hook that may throw synchronously or reject, turning both into a logged
 * `undefined`. `Promise.resolve().then(fn)` moves the call inside the promise chain so a sync
 * throw becomes a rejection the `.catch` can see (it previously escaped `Promise.resolve(fn())`).
 */
export function callHookSafely(
    p: IntegrationProvider,
    hookName: string,
    context: IntegrationContext,
    fn: () => Contribution[] | undefined | Promise<Contribution[] | undefined>,
): Promise<Contribution[] | undefined> {
    return Promise.resolve().then(fn).catch((err: unknown) => {
        context.outputChannel.appendLine(`[${p.id}] ${hookName} failed: ${errorMessage(err)}`);
        return undefined;
    });
}

/** Session window stamped on every stored integration payload. */
export interface MetaStamp {
    readonly capturedAt: number;
    readonly sessionWindow: { readonly start: number; readonly end: number };
}

/**
 * Wrap one meta payload for `SessionMeta.integrations[key]`, adding when it was captured.
 *
 * Plain objects are shallow-copied and stamped. Arrays and primitives are stored under `value`:
 * spreading an array (`{ ...[a, b] }`) used to turn it into `{ "0": a, "1": b }`, silently
 * destroying the list a provider contributed.
 */
export function wrapMetaPayload(c: MetaContribution, stamp: MetaStamp): Record<string, unknown> {
    const payload = c.payload;
    const isPlainObject = typeof payload === 'object' && payload !== null && !Array.isArray(payload);
    const wrapped: Record<string, unknown> = isPlainObject
        ? { ...(payload as Record<string, unknown>) }
        : { value: payload };
    wrapped.capturedAt = stamp.capturedAt;
    wrapped.sessionWindow = { start: stamp.sessionWindow.start, end: stamp.sessionWindow.end };
    return wrapped;
}
