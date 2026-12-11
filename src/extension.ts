/**
 * Extension entry point for Saropa Capture.
 *
 * Activates the sidebar log viewer, session history, capture pipeline, integrations,
 * and all commands. Registers webview providers, URI handler, and config listeners.
 */

import * as vscode from 'vscode';
import { setExtensionLogger } from './modules/misc/extension-logger';
import { setGlobalProjectIndexer } from './modules/project-indexer/project-indexer';
import { runActivation, ActivationRefs } from './extension-activation';
import { disposeComparisonPanel } from './ui/session/session-comparison';
import { disposeAnalysisPanel } from './ui/analysis/analysis-panel';
import { disposeSignalTabPanel } from './ui/viewer-panels/signal-tab-panel';
import { disposeBugReportPanel } from './ui/panels/bug-report-panel';
import { disposeTimelinePanel } from './ui/panels/timeline-panel';
import { disposeFlowMapPanel } from './ui/panels/flow-map-panel';
import { disposeKeyboardShortcutsPanel } from './ui/panels/keyboard-shortcuts-panel';
import { disposeScreenshotGalleryPanel } from './ui/panels/screenshot-gallery-panel';
import { clearVmServiceUris } from './modules/screenshot/vm-service-uri';
import { disposeSignalReportPanel } from './ui/signals/signal-report-panel';
import type { SaropaLogCaptureApi } from './api-types';

/** Refs returned by runActivation; used in deactivate to stop sessions, dispose API, indexer and pop-out. */
let activationRefs: ActivationRefs | null = null;

export function activate(context: vscode.ExtensionContext): SaropaLogCaptureApi {
    const outputChannel = vscode.window.createOutputChannel('Saropa Capture');
    setExtensionLogger(outputChannel);

    activationRefs = runActivation(context, outputChannel);
    return activationRefs.api;
}

/**
 * Upper bound on how long deactivate waits for session finalization. Finalization runs
 * integration providers' onSessionEnd (third-party code included), and a provider that never
 * settles must not hang window close / reload; past this, the remaining cleanup runs anyway.
 */
const deactivateFinalizeTimeoutMs = 4000;

/**
 * Returns a promise so VS Code waits for the sessions to be finalized (metadata and sidecars
 * written) before the extension host goes away. It used to fire stopAll() without awaiting it,
 * and stopAll only closed the files, so provider output from the final session was lost.
 */
export async function deactivate(): Promise<void> {
    if (activationRefs) {
        const refs = activationRefs;
        activationRefs = null;
        // Dispose API listeners before stopping sessions (removes event bridges cleanly).
        refs.disposeApi();
        // Stop all log sessions first, then dispose indexer and pop-out (order matters for cleanup).
        await stopAllBounded(refs);
        refs.projectIndexer?.dispose();
        refs.projectIndexer = null;
        setGlobalProjectIndexer(null);
        refs.popOutPanel?.dispose();
    }
    // Dispose editor panels that are not tied to activationRefs.
    disposeComparisonPanel();
    disposeAnalysisPanel();
    disposeSignalTabPanel();
    disposeBugReportPanel();
    disposeTimelinePanel();
    disposeFlowMapPanel();
    disposeSignalReportPanel();
    disposeKeyboardShortcutsPanel();
    disposeScreenshotGalleryPanel();
    clearVmServiceUris();
}

/**
 * Finalize every session, but give up waiting after deactivateFinalizeTimeoutMs. A failure is
 * swallowed: deactivate must always reach the rest of its cleanup.
 */
async function stopAllBounded(refs: ActivationRefs): Promise<void> {
    const stopping = refs.sessionManager?.stopAll();
    if (!stopping) { return; }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, deactivateFinalizeTimeoutMs); });
    try {
        await Promise.race([stopping.catch(() => { /* logged by stopAll per session */ }), timeout]);
    } finally {
        // Clear the timer so a fast finalization does not keep a pending timeout alive.
        if (timer) { clearTimeout(timer); }
    }
}
