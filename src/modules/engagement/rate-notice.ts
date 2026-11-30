/**
 * One-time "please rate" toast. Shown once per install, never again.
 * Follows the fire-and-forget, never-throws contract of the other notice modules.
 */

import * as vscode from 'vscode';
import { t } from '../../l10n';
import { logExtensionInfo } from '../misc/extension-logger';

/** Set true before the toast is shown; never cleared. */
const SHOWN_KEY = 'slc.rate.shown';

/** Legacy outcome key from v9.9.0; if set, the user already interacted with the old prompt. */
const LEGACY_OUTCOME_KEY = 'slc.rateOutcome';

/** Legacy activation counter from v9.9.0; cleared during migration. */
const LEGACY_COUNT_KEY = 'slc.rateActivationCount';

/** VS Code Marketplace review URL (publisher.extensionName from package.json). */
const MARKETPLACE_REVIEW_URL =
    'https://marketplace.visualstudio.com/items?itemName=saropa.saropa-log-capture&ssr=false#review-details';

/** Open VSX review URL. */
const OPEN_VSX_REVIEW_URL =
    'https://open-vsx.org/extension/saropa/saropa-log-capture/reviews';

/**
 * Show the rating prompt exactly once. Safe to call on every activation —
 * returns immediately after the first showing. Never throws.
 */
export function maybeShowRatePrompt(context: vscode.ExtensionContext): void {
    try {
        // Already shown in a previous activation — nothing to do.
        if (context.globalState.get<boolean>(SHOWN_KEY)) { return; }

        // Migrate: users who already saw or dismissed the old v9.9.0 prompt.
        const legacy = context.globalState.get<string>(LEGACY_OUTCOME_KEY);
        if (legacy === 'rated' || legacy === 'dismissed') {
            // Mark shown so this branch never runs again, then clean up the old keys.
            void context.globalState.update(SHOWN_KEY, true);
            void context.globalState.update(LEGACY_OUTCOME_KEY, undefined);
            void context.globalState.update(LEGACY_COUNT_KEY, undefined);
            return;
        }

        // Set the flag BEFORE showing, so closing the toast without clicking
        // a button still counts — the user saw it, it never comes back.
        void context.globalState.update(SHOWN_KEY, true);

        const marketplaceLabel = t('rate.action.rateMarketplace');
        const openVsxLabel = t('rate.action.rateOpenVsx');

        logExtensionInfo('rate', 'showing one-time rating prompt');

        void vscode.window.showInformationMessage(
            t('rate.prompt'),
            marketplaceLabel,
            openVsxLabel,
        ).then(
            choice => {
                // Open whichever review page the user chose (or do nothing on dismiss).
                if (choice === marketplaceLabel) {
                    void vscode.env.openExternal(vscode.Uri.parse(MARKETPLACE_REVIEW_URL));
                    logExtensionInfo('rate', 'user chose Marketplace');
                } else if (choice === openVsxLabel) {
                    void vscode.env.openExternal(vscode.Uri.parse(OPEN_VSX_REVIEW_URL));
                    logExtensionInfo('rate', 'user chose Open VSX');
                }
            },
            // Thenable has no .catch(); release gracefully if the host rejects.
            () => { logExtensionInfo('rate', 'prompt rejected by host'); },
        );
    } catch {
        // Non-critical: swallow so activation is never blocked.
    }
}
