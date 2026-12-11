/**
 * Registry for integration providers. Called from session-lifecycle: getHeaderContributions
 * before LogSession.start(), runOnSessionStartAsync after start (optionally merges async
 * header + meta when options provided), runOnSessionEnd during finalizeSession to merge
 * meta and write sidecar files.
 *
 * Every provider hook is fault-isolated (see registry-helpers.ts): providers can be registered by
 * other extensions through the public API, so one misbehaving provider must never stop capture
 * start or finalization.
 */

import * as vscode from 'vscode';
import type {
    IntegrationProvider, IntegrationContext, IntegrationEndContext,
    Contribution, MetaContribution, StreamingWriter,
} from './types';
import type { SessionMetadataStore } from '../session/session-metadata';
import type { LogSession } from '../capture/log-session';
import { callHookSafely, errorMessage, probeEnabled, wrapMetaPayload } from './registry-helpers';

/** Options for runOnSessionStartAsync: when provided, async provider contributions (header + meta) are applied to this session and merged at session end. */
export interface RunOnSessionStartAsyncOptions {
    logSession: LogSession;
    pendingAsyncMeta: MetaContribution[];
}

/** Async start-phase state for one session; see `pendingAsync`. */
interface PendingAsync {
    readonly logSession: LogSession;
    readonly pendingAsyncMeta: MetaContribution[];
}

function collectProviderEndContributions(
    p: IntegrationProvider,
    context: IntegrationEndContext,
    metaOut: MetaContribution[],
    sidecarOut: (Contribution & { kind: 'sidecar' })[],
): Promise<{ contributed: boolean }> {
    // callHookSafely: a NON-async onSessionEnd that throws synchronously used to escape
    // `Promise.resolve(p.onSessionEnd(context))` before the .catch existed, aborting finalization.
    return callHookSafely(p, 'onSessionEnd', context, () => p.onSessionEnd!(context)).then(contributions => {
        if (!contributions) { return { contributed: false }; }
        let contributed = false;
        for (const c of contributions) {
            if (c.kind === 'meta') { metaOut.push(c); contributed = true; }
            if (c.kind === 'sidecar') { sidecarOut.push(c); contributed = true; }
        }
        return { contributed };
    });
}

export class IntegrationRegistry {
    private readonly providers: IntegrationProvider[] = [];
    /**
     * Async start-phase state, keyed by the LogSession itself. It used to be keyed by the log
     * file path captured at start, but a session that SPLITS gets a new `fileUri` (part 2, …),
     * so late async contributions and the end-of-session merge looked up a path that no longer
     * matched and the provider's meta was silently lost. The object identity survives splits.
     */
    private readonly pendingAsync = new Map<LogSession, PendingAsync>();

    /**
     * Register a provider. Returns false (and changes nothing) when a provider with the same id is
     * already registered, so the caller can warn and hand back a no-op disposable — otherwise
     * disposing the ignored duplicate would unregister the ORIGINAL provider by id.
     */
    register(provider: IntegrationProvider): boolean {
        if (this.providers.some(p => p.id === provider.id)) { return false; }
        this.providers.push(provider);
        return true;
    }

    /** True when `provider` (this exact object) is the registered provider for its id. */
    isRegistered(provider: IntegrationProvider): boolean {
        return this.providers.includes(provider);
    }

    unregister(id: string): void {
        const i = this.providers.findIndex(p => p.id === id);
        if (i !== -1) { this.providers.splice(i, 1); }
    }

    /**
     * Returns header lines and contributor ids (sync). Call before LogSession.start(). Never
     * throws; provider errors are logged and skipped.
     *
     * A provider whose isEnabled is ASYNC cannot be waited for here (the header is written before
     * any await), so it is skipped on this path and handled by runOnSessionStartAsync instead,
     * which awaits the answer and then appends that provider's sync header lines to the header.
     * Previously an async isEnabled was simply treated as `false`, dropping its header for good.
     */
    getHeaderContributions(context: IntegrationContext): { lines: string[]; contributorIds: string[] } {
        const lines: string[] = [];
        const contributorIds: string[] = [];
        for (const p of this.providers) {
            if (!p.onSessionStartSync || !this.isSyncEnabled(p, context)) { continue; }
            const header = this.syncHeaderLines(p, context);
            if (header.length === 0) { continue; }
            lines.push(...header);
            contributorIds.push(p.id);
        }
        return { lines, contributorIds };
    }

    /** True only for a provider whose isEnabled answered `true` synchronously (throws are logged). */
    private isSyncEnabled(p: IntegrationProvider, context: IntegrationContext): boolean {
        try {
            return p.isEnabled(context) === true;
        } catch (err) {
            context.outputChannel.appendLine(`[${p.id}] isEnabled failed: ${errorMessage(err)}`);
            return false;
        }
    }

    /** Run a provider's onSessionStartSync and keep only header lines; throws are logged. */
    private syncHeaderLines(p: IntegrationProvider, context: IntegrationContext): string[] {
        let contributions: Contribution[] | undefined;
        try {
            contributions = p.onSessionStartSync?.(context);
        } catch (err) {
            context.outputChannel.appendLine(`[${p.id}] onSessionStartSync failed: ${errorMessage(err)}`);
            return [];
        }
        const out: string[] = [];
        for (const c of contributions ?? []) {
            if (c.kind === 'header' && c.lines.length) { out.push(...c.lines); }
        }
        return out;
    }

    /** Ids of providers that contributed in the last runOnSessionEnd (for status bar). */
    private lastEndContributorIds: string[] = [];

    /**
     * Runs all enabled providers' onSessionEnd, merges meta into SessionMeta.integrations,
     * and writes sidecar files. Logs errors and continues; never throws.
     */

    async runOnSessionEnd(
        context: IntegrationEndContext,
        metadataStore: SessionMetadataStore,
    ): Promise<{ contributorIds: string[] }> {
        const metaContributions: MetaContribution[] = [];
        const sidecarContributions: (Contribution & { kind: 'sidecar' })[] = [];
        const contributorIds: string[] = [];

        const pending = this.takePendingAsync(context.logUri);
        if (pending?.pendingAsyncMeta.length) {
            metaContributions.push(...pending.pendingAsyncMeta);
        }

        for (const p of [...this.providers]) {
            if (!p.onSessionEnd) { continue; }
            // probeEnabled: a throwing isEnabled used to reject this whole method and skip
            // every later provider plus the metadata save.
            const enabled = await probeEnabled(p, context).enabled;
            if (!enabled) { continue; }
            const result = await collectProviderEndContributions(p, context, metaContributions, sidecarContributions);
            if (result.contributed) { contributorIds.push(p.id); }
        }
        this.lastEndContributorIds = contributorIds;

        if (metaContributions.length > 0) {
            try {
                const meta = await metadataStore.loadMetadata(context.logUri);
                if (!meta.integrations) { meta.integrations = {}; }
                const stamp = {
                    capturedAt: context.sessionEndTime,
                    sessionWindow: { start: context.sessionStartTime, end: context.sessionEndTime },
                };
                for (const c of metaContributions) {
                    meta.integrations[c.key] = wrapMetaPayload(c, stamp);
                }
                await metadataStore.saveMetadata(context.logUri, meta);
            } catch (err) {
                context.outputChannel.appendLine(`Integration meta save failed: ${errorMessage(err)}`);
            }
        }

        for (const c of sidecarContributions) {
            try {
                const uri = vscode.Uri.joinPath(context.logDirUri, c.filename);
                const buf = typeof c.content === 'string'
                    ? Buffer.from(c.content, 'utf-8')
                    : c.content;
                await vscode.workspace.fs.writeFile(uri, buf);
            } catch (err) {
                context.outputChannel.appendLine(`Sidecar write failed (${c.filename}): ${errorMessage(err)}`);
            }
        }
        return { contributorIds };
    }

    /**
     * Remove and return the async start-phase state for the session whose CURRENT file is
     * `logUri` (the finalize path passes the live part's uri, which after a split is part N).
     */
    private takePendingAsync(logUri: vscode.Uri): PendingAsync | undefined {
        for (const [logSession, pending] of this.pendingAsync) {
            if (logSession.fileUri.fsPath === logUri.fsPath) {
                this.pendingAsync.delete(logSession);
                return pending;
            }
        }
        return undefined;
    }

    getLastEndContributorIds(): string[] {
        return [...this.lastEndContributorIds];
    }

    /**
     * Start streaming providers. Called after LogSession.start() to let
     * providers that spawn long-running child processes (e.g. adb logcat)
     * begin pushing lines into the session via writer.writeLine().
     */
    runOnSessionStartStreaming(context: IntegrationContext, writer: StreamingWriter): void {
        for (const p of [...this.providers]) {
            if (!p.onSessionStartStreaming) { continue; }
            const probe = probeEnabled(p, context);
            if (!probe.isAsync) {
                // Sync answer: start immediately (same tick), as before, so streaming begins with
                // the session and no line from the child process predates the subscription.
                if (probe.syncValue) { this.startStreaming(p, context, writer); }
                continue;
            }
            // Async isEnabled (allowed by the public contract) used to be treated as false here.
            // Wait for it; skip if the provider was unregistered meanwhile.
            void probe.enabled.then(enabled => {
                if (enabled && this.isRegistered(p)) { this.startStreaming(p, context, writer); }
            });
        }
    }

    /** Call one provider's onSessionStartStreaming, logging a throw instead of propagating it. */
    private startStreaming(p: IntegrationProvider, context: IntegrationContext, writer: StreamingWriter): void {
        try {
            p.onSessionStartStreaming?.(context, writer);
        } catch (err) {
            context.outputChannel.appendLine(`[${p.id}] onSessionStartStreaming failed: ${errorMessage(err)}`);
        }
    }

    /**
     * Forward a DAP process event PID to all streaming providers that
     * implement onProcessId (e.g. adb logcat PID filtering).
     *
     * A throw is isolated per provider (the next one still gets the PID) and reported through
     * `log`, the same "[id] hook failed: message" line the other hooks write. It used to be
     * swallowed silently on the assumption that "the provider logs it", which third-party
     * providers registered through the public API do not, so a broken hook was invisible.
     */
    dispatchProcessId(processId: number, log?: (message: string) => void): void {
        for (const p of [...this.providers]) {
            if (!p.onProcessId) { continue; }
            try {
                p.onProcessId(processId);
            } catch (err) {
                log?.(`[${p.id}] onProcessId failed: ${errorMessage(err)}`);
            }
        }
    }

    /**
     * Runs onSessionStartAsync for all enabled providers. When options are provided, async
     * contributions (header + meta) are applied and merged at session end.
     *
     * Also the deferred half of getHeaderContributions: a provider whose isEnabled answered with
     * a promise had its onSessionStartSync skipped there, so it runs here once the answer is in.
     */
    runOnSessionStartAsync(context: IntegrationContext, options?: RunOnSessionStartAsyncOptions): void {
        const pending: PendingAsync | undefined = options
            ? { logSession: options.logSession, pendingAsyncMeta: options.pendingAsyncMeta }
            : undefined;
        if (pending) { this.pendingAsync.set(pending.logSession, pending); }
        for (const p of [...this.providers]) {
            if (!p.onSessionStartAsync && !p.onSessionStartSync) { continue; }
            const probe = probeEnabled(p, context);
            void probe.enabled
                .then(enabled => (enabled ? this.collectStartContributions(p, context, probe.isAsync) : []))
                .then(contributions => this.applyStartContributions(pending, contributions));
        }
    }

    /** Gather one provider's late start contributions; both hooks are fault-isolated. */
    private async collectStartContributions(
        p: IntegrationProvider,
        context: IntegrationContext,
        isEnabledWasAsync: boolean,
    ): Promise<Contribution[]> {
        const out: Contribution[] = [];
        if (isEnabledWasAsync && p.onSessionStartSync) {
            const sync = await callHookSafely(p, 'onSessionStartSync', context, () => p.onSessionStartSync!(context));
            out.push(...(sync ?? []));
        }
        if (p.onSessionStartAsync) {
            const late = await callHookSafely(p, 'onSessionStartAsync', context, () => p.onSessionStartAsync!(context));
            out.push(...(late ?? []));
        }
        return out;
    }

    /**
     * Apply late start contributions to the session they were collected for. Ignored once the
     * session has finalized (its entry is gone), since its header and metadata are already saved.
     */
    private applyStartContributions(pending: PendingAsync | undefined, contributions: readonly Contribution[]): void {
        if (!pending || contributions.length === 0) { return; }
        if (this.pendingAsync.get(pending.logSession) !== pending) { return; }
        for (const c of contributions) {
            if (c.kind === 'header' && c.lines.length) {
                pending.logSession.appendHeaderLines(c.lines);
            }
            if (c.kind === 'meta') {
                pending.pendingAsyncMeta.push(c);
            }
        }
    }
}
