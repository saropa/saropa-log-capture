/**
 * Activation wiring for live app inspection. Connects to a Flutter app's VM Service when
 * the Dart debug adapter announces it, and stops when the debug session ends.
 * Opt-out through `saropaCapture.integrations.vmInspect.enabled`.
 */

import * as vscode from 'vscode';
import WebSocket from 'ws';
import type { SessionManagerImpl } from '../session/session-manager';
import { toVmServiceWsUri } from '../screenshot/vm-service-uri';
import { screenshotBaseFromLogPath } from '../screenshot/screenshot-store';
import { VmRpcClient, type VmSocket } from './vm-rpc-client';
import { VmInspectSession, type VmInspectDoc } from './vm-inspect-session';

export const VM_INSPECT_SIDECAR_EXT = '.vm-inspect.json';

interface VmInspectWiringDeps {
    readonly context: vscode.ExtensionContext;
    readonly sessionManager: SessionManagerImpl;
    readonly log: (message: string) => void;
}

const isEnabled = (): boolean =>
    vscode.workspace.getConfiguration('saropaCapture').get<boolean>('integrations.vmInspect.enabled', true);

export function registerVmInspect(deps: VmInspectWiringDeps): void {
    const sessions = new Map<string, VmInspectSession>();
    const stopFor = (id: string): void => { sessions.get(id)?.stop(); sessions.delete(id); };

    deps.context.subscriptions.push(
        vscode.debug.onDidReceiveDebugSessionCustomEvent((e) => {
            if (e.event !== 'dart.debuggerUris' || !isEnabled()) { return; }
            const body = e.body as { vmServiceUri?: unknown } | undefined;
            if (typeof body?.vmServiceUri !== 'string' || !body.vmServiceUri) { return; }
            stopFor(e.session.id);
            void startSession(e.session.id, toVmServiceWsUri(body.vmServiceUri), deps, sessions);
        }),
        vscode.debug.onDidTerminateDebugSession((s) => stopFor(s.id)),
        { dispose: () => { for (const id of [...sessions.keys()]) { stopFor(id); } } },
    );
}

async function startSession(
    id: string, wsUri: string, deps: VmInspectWiringDeps, sessions: Map<string, VmInspectSession>,
): Promise<void> {
    // Loopback only: the VM Service is always local, and this socket must never leave the machine.
    if (!/^wss?:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(wsUri)) {
        deps.log(`vm-inspect: ignoring non-loopback VM Service address`);
        return;
    }
    let lastLogPath = deps.sessionManager.getActiveSession()?.fileUri.fsPath;
    const writeDoc = (doc: VmInspectDoc): void => {
        lastLogPath = deps.sessionManager.getActiveSession()?.fileUri.fsPath ?? lastLogPath;
        if (!lastLogPath) { return; }
        const uri = vscode.Uri.file(`${screenshotBaseFromLogPath(lastLogPath)}${VM_INSPECT_SIDECAR_EXT}`);
        vscode.workspace.fs.writeFile(uri, Buffer.from(JSON.stringify(doc, null, 2), 'utf8'))
            .then(undefined, (e: unknown) => deps.log(`vm-inspect: sidecar write failed: ${String(e)}`));
    };
    try {
        const client = await VmRpcClient.connect(() => new WebSocket(wsUri) as unknown as VmSocket);
        const session = new VmInspectSession(client, {
            marker: (text) => { deps.sessionManager.insertMarker(text); },
            saveDoc: writeDoc,
            log: deps.log,
        });
        sessions.set(id, session);
        await session.start();
        deps.log(`vm-inspect: connected (${wsUri})`);
    } catch (e) {
        // Soft: a release-mode app or a closed port just means no live inspection.
        deps.log(`vm-inspect: not connected: ${String(e)}`);
        sessions.get(id)?.stop();
        sessions.delete(id);
    }
}
