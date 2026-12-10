/**
 * A `vscode.Event` that knows whether anyone is subscribed.
 *
 * `vscode.EventEmitter` does not expose its listener count, and the public `onDidWriteLine`
 * event sits on the capture hot path: without a count, every captured line built an event object
 * for zero subscribers. Wrapping the emitter's `event` lets the producer skip that work.
 */

import * as vscode from 'vscode';

/** Emitter facade with a subscriber check. */
export interface CountedEvent<T> {
    readonly event: vscode.Event<T>;
    hasListeners(): boolean;
    fire(value: T): void;
    dispose(): void;
}

/** Create an event whose subscriptions are counted (each disposable decrements once). */
export function createCountedEvent<T>(): CountedEvent<T> {
    const emitter = new vscode.EventEmitter<T>();
    let count = 0;
    const event: vscode.Event<T> = (listener, thisArgs, disposables) => {
        const inner = emitter.event(listener, thisArgs);
        count++;
        let disposed = false;
        const sub = new vscode.Disposable(() => {
            // Guard: consumers sometimes dispose twice; the count must not go negative.
            if (disposed) { return; }
            disposed = true;
            count--;
            inner.dispose();
        });
        disposables?.push(sub);
        return sub;
    };
    return {
        event,
        hasListeners: () => count > 0,
        fire: (value) => emitter.fire(value),
        dispose: () => { count = 0; emitter.dispose(); },
    };
}
