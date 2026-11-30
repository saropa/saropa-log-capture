# Bug 129 — Rating prompt differs from the shared Saropa prompt

## Status: Fixed

<!-- Status values: Open → Investigating → Fix Ready → Fixed (pending review) → Closed -->

## Severity: Low

Every user sees the prompt. It fires on activations instead of real use, offers no Open VSX link and uses different wording.

## Problem

Published: yes. Marketplace: a gallery-sourced install of 9.9.0 is present on the maintainer's machine. Open VSX: `scripts/modules/publish/orchestrator.py:348-349` publishes there when `OVSX_PAT` is set (the step is skipped without it); URL in `scripts/modules/publish/constants.py:22`. The live store listings were not queried.

Differences between the current prompt and the required one:

| Aspect | Current | Required |
|---|---|---|
| Counts | activations (`src/extension-activation.ts:411-413`, 15 s after activate) | successful captured debug sessions |
| First prompt | 15th activation (`rate-notice-helpers.ts:10`, `RATE_ACTIVATION_THRESHOLD`) | 2nd successful use |
| Message | `rate.prompt`: "Enjoying Saropa Capture? A quick rating on the Marketplace helps others find it." (`src/l10n/strings-b.ts:286`) | new wording below, with listing and issues links |
| Buttons | `Rate` / `Not now` / `Don't Ask Again` (`rate-notice.ts:56-58`) | `Rate on Marketplace` / `Rate on Open VSX` / `Not now` / `Don’t ask again` |
| Open VSX | absent | review button |
| `Not now` | resets counter, asks after 15 more activations (`rate-notice.ts:80-82`) | asks after 10 more uses |
| Stacked toasts | possible only across activations | in-flight guard needed once counting per session |

Related files: `src/modules/engagement/rate-notice.ts`, `rate-notice-helpers.ts`, `src/test/modules/engagement/rate-notice-helpers.test.ts`.

## Trigger

**Event:** the 2nd debug session captured and finalized with at least one line.

**Call site:** `src/modules/session/session-manager-stop.ts:103-115`, after `await finalizeSession(...)` returns, when `stats.lineCount > 0` (`stats` built at line 82). Child sessions already return early, so one debug run counts once. `stopSessionImpl` has no `ExtensionContext`; thread a callback through `StopSessionDeps`.

Remove the activation-time call at `src/extension-activation.ts:413`.

## Required behavior

Reference implementation: `D:\src\saropa_lints\extension\src\ratePrompt.ts` (called from `extension\src\extension.ts:1014`). Copy the flow, with the wording below (newer than the reference's) and the in-flight guard (missing from the reference).

**Message** (one localized string; the two URLs are passed as `{url}` and `{issuesUrl}`-style parameters so translators cannot alter them):

> Finding Saropa Capture helpful? A quick rating or review helps other developers find it, and it really motivates the people building it. Every one counts! If it could be more helpful, please raise an issue report. [View the store page](https://marketplace.visualstudio.com/items?itemName=saropa.saropa-log-capture) · [Report an issue](https://github.com/saropa/saropa-log-capture/issues)

"View the store page" is the plain listing URL, not the review tab. "Report an issue" is this repository's GitHub issues page.

**Buttons, in this order:** `Rate on Marketplace`, `Rate on Open VSX`, `Not now`, `Don’t ask again`

**URLs** (extension id `saropa.saropa-log-capture`):

| Use | URL |
|---|---|
| Inline "View the store page" link | https://marketplace.visualstudio.com/items?itemName=saropa.saropa-log-capture |
| `Rate on Marketplace` | https://marketplace.visualstudio.com/items?itemName=saropa.saropa-log-capture&ssr=false#review-details |
| `Rate on Open VSX` | https://open-vsx.org/extension/saropa/saropa-log-capture/reviews |
| Inline "Report an issue" link | https://github.com/saropa/saropa-log-capture/issues |

**Rules**

1. Count successful real uses of the main feature (see "Trigger"). Activation does not count.
2. First prompt on the 2nd successful use: show when `useCount >= 2 + deferrals * 10`.
3. `Rate on Marketplace` or `Rate on Open VSX`: store `dismissed = true`, open that review URL. Never ask again.
4. `Don’t ask again`: store `dismissed = true`.
5. `Not now`, or the toast closed without a choice: `deferrals + 1` (asks again after 10 more uses).
6. When `dismissed` is true, return before counting or showing.
7. State lives in `context.globalState`: `slc.rate.dismissed`, `slc.rate.useCount`, `slc.rate.deferred`.
8. Only one toast at a time: hold an in-memory "prompt open" flag while the toast is unresolved, so a further use cannot stack a second one.
9. Fire-and-forget; a failure in the prompt never affects the feature that triggered it.
10. Clicking either inline link does not resolve the toast and cannot be detected, so it changes no state. Only the buttons and closing the toast do.

"Saropa Capture" is the brand used by the current prompt string. The published `displayName` is still "Saropa Log Capture" (see bug 127); the extension id stays `saropa.saropa-log-capture` either way.

**Opt-out setting:** no proactive-nudge setting was found in `package.json`. `saropaCapture.learning.*` is feature-specific. If a general one is added later, this prompt must respect it.

**Localization:** host strings in `src/l10n/strings-b.ts` via `t()`. Replace `rate.prompt`, retire `rate.action.rate`, add keys for the two rate buttons; `learning.notNow` is reusable, `action.dontAskAgain` has different casing and apostrophe, so add a dedicated key. Add English sources only; the machine-translation run is operator-only.

## Migration of stored state

| Existing key | Meaning | Action |
|---|---|---|
| `slc.rateOutcome = 'rated'` | opened the review page | treat as `slc.rate.dismissed = true` |
| `slc.rateOutcome = 'dismissed'` | chose Don't Ask Again | treat as `slc.rate.dismissed = true` |
| `slc.rateActivationCount` | activation count | ignore; do not copy into `slc.rate.useCount` |

Apply the check before any counting or showing, so no opted-out user is asked again. A past `Not now` left no marker (the counter was reset to 0), so those users start from zero.

## CLI

No CLI. `package.json` has no `bin`; `scripts/**` and `src/**` are excluded by `.vscodeignore`; `scripts/` holds maintainer tooling only.

## Proposed Fix

Rewrite `rate-notice.ts` and `rate-notice-helpers.ts` to the behavior above, move the call to session finalize, and keep the existing `logExtensionInfo('rate', ...)` decision logging.

## Acceptance criteria

- [ ] No prompt on activation, install or reload alone.
- [ ] No prompt after the 1st successful use; prompt after the 2nd.
- [ ] Failed or canceled uses do not count.
- [ ] Message text and four button labels match this report exactly in English; all are localized strings.
- [ ] "View the store page" opens the plain listing page, "Report an issue" opens the GitHub issues page, and each rate button opens its own review URL.
- [ ] Either rate button, or `Don’t ask again`, means no prompt ever again, including after restart and update.
- [ ] `Not now` and closing the toast each bring the prompt back on the 10th following use, not before.
- [ ] A second qualifying use while the toast is open shows no second toast.
- [ ] Unit tests cover threshold, deferral, dismissal and any migration.
- [ ] Toast seen in an Extension Development Host (screenshot), light and dark theme, both links rendered as links.
- [ ] `CHANGELOG.md` updated.
- [ ] A user with `slc.rateOutcome` set to either value is never prompted (tested).
- [ ] A session with zero captured lines does not count.
- [ ] `npm run compile` passes, including the l10n and NLS verifiers.

## Changes Made

## Tests Added

## Commits
