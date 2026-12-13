# Changelog

All notable changes to Saropa Log Capture will be documented in this file.

**VS Code Marketplace** - [marketplace.visualstudio.com / saropa.saropa-log-capture](https://marketplace.visualstudio.com/items?itemName=saropa.saropa-log-capture)

**Open VSX Registry** - [open-vsx.org / extension / saropa / saropa-log-capture](https://open-vsx.org/extension/saropa/saropa-log-capture)

**GitHub Source Code** - [github.com / saropa / saropa-log-capture](https://github.com/saropa/saropa-log-capture)

**Full Release History** - [saropa.com / developers / saropa-log-capture / changelog](https://saropa.com/developers/saropa-log-capture/changelog/)

<!-- MAINTENANCE NOTES -- IMPORTANT --

    The format is based on [Keep a Changelog](https://keepachangelog.com/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

    **Overview** — Each release (and [Unreleased]) opens with one plain-language line for humans—user-facing only, casual wording—then end it with: [log](https://github.com/saropa/saropa-log-capture/blob/vX.Y.Z/CHANGELOG.md) · [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#vX-Y-Z) substituting X.Y.Z (dots become hyphens in the anchor).

    **Tagged changelog** — Published versions use git tag **`vx.y.z`**; compare to [current `main`](https://github.com/saropa/saropa-log-capture/blob/main/CHANGELOG.md).

    **Published version**: See field "version": "x.y.z" in [package.json](./package.json)

    NOTE: try to keep this file to approx 500 lines
    
cspell:disable
-->

---

## [Unreleased]
When you debug a Flutter app, Saropa Capture now also saves its Flutter errors, memory use and web requests next to the log. [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#unreleased)

### Added

- Live app inspection: while a Flutter debug app runs, each Flutter error adds a marker line to the log with the error, its library, the app's memory use and the count of failed web requests. The full error with stack trace, a memory snapshot (largest classes) and the app's web requests (method, address, status, timing) are saved beside the log as `<log>.vm-inspect.json`. Request headers, bodies and query values are never saved. Works in debug and profile runs; turn it off with `saropaCapture.integrations.vmInspect.enabled`
- Shared `.slc` bundles include the new `.vm-inspect.json` file

### Internal

- Lint now reports un-awaited and misused promises, and a VS Code task lists all lint findings in the Problems tab when the folder opens

---

## [9.11.0]
Other extensions can now send their output to Saropa Capture without a debug run, attach clickable file links to it, and find out whether each line was captured, with a new guide that explains how. [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#v9-11-0)

### Added

- `EXTENSION_API.md`: a self-contained integration guide covering every capture route, the full extension API with copy-paste types, session metadata and sidecar files, the exact formats that become clickable source links, how severity and tags are detected, options for apps outside VS Code, and a troubleshooting checklist. Linked from the README's Extension API section
- The extension API now works with no debug session running: the first line or marker opens its own log, which appears in the log viewer and Logs list like any other. It closes when you run Stop, when a debug capture starts, when capture is switched off, or when VS Code shuts down
- Lines written through the API can carry a source file, line, and column (`sourcePath`, `sourceLine`, `sourceColumn`), shown as a clickable link in the log viewer and written to the file when `includeSourceLocation` is on
- `writeLine` now reports what happened to the line: `written`, `queued`, `noSession`, `disabled`, `paused`, `excluded`, `floodSuppressed`, or `spamSuppressed`
- New `writeLines` method writes a batch of lines in one call and returns one result per line
- `writeLine`, `writeLines`, `insertMarker`, and `getSessionInfo` can target a specific debug session by ID, and `getSessionInfo` now returns that ID as `debugSessionId`

### Changed

- The extension API is now `apiVersion` 3. JavaScript written for version 2 keeps working; check `api.apiVersion >= 3` before using the new features
- TypeScript consumers may need small updates: `writeLine` returns a result instead of `void` (affects mocks and other implementations of the interface), and values read from an integration provider's `context.config` are now `unknown` and must be narrowed before use
- The API type definitions no longer import internal files, so `api-types.ts` can be copied straight into another extension. It now also declares the `onSessionStartStreaming` and `onProcessId` provider hooks
- `getDailySummary` now covers every workspace folder instead of only the first, and caches each day's result until the logs or settings change

### Fixed

- The API's log start and end events now fire only when a log is really opened or closed, and point to that log's own file
- `getSessionInfo` now describes the same log that `writeLine` writes to
- An integration provider that throws or rejects no longer stops a log from starting or being saved
- Integration providers with an asynchronous `isEnabled` check are now honored for header lines and streaming
- Registering a second integration provider with an existing ID now logs a warning, and disposing it no longer removes the original
- Integration metadata is no longer lost when a log splits into parts, and list-shaped metadata is saved intact under `value`
- Script locations hosted at a web address are no longer turned into broken file links
- 256-color and truecolor terminal color codes now display the correct colors
- Integration providers' end-of-session step now runs when capture is switched off or VS Code shuts down, so their metadata and sidecar files are no longer lost. On shutdown it waits at most 4 seconds
- Errors thrown by an integration provider's `onProcessId` hook are now logged to the output channel instead of being silently ignored
- Two logs started in the same second in the same folder (for example an API log and a debug run) now get separate files instead of writing into one
- The API's no-debug-session log now closes correctly when a debug capture finishes starting while it is still opening, and when Stop is pressed while it is still opening
- A log being opened at the moment capture is switched off is now closed instead of staying open

---

## [9.10.0]

Problem reports from Saropa Translate are now recognized, host notifications speak the user's language instead of hard-coded English, and nine translation-pipeline bugs are fixed. [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#v9-10-0)

### Added

- Problems that Saropa Translate leaves for the other Saropa tools (missing placeholders, broken plurals, hand-edited translations) are now read instead of being ignored

### Changed

- All host notifications (error, warning, info messages) now go through the localization pipeline instead of being hard-coded English
- Localization guide updated to describe the current Qwen/Ollama translation pipeline (was still describing the removed NLLB/Google pipeline)
- Added saropa.com backlinks to every release entry in CHANGELOG and archive, plus a "Full Release History" header link, to signal the canonical source for search engines
- Added `"homepage"` to package.json pointing to saropa.com/developers/

### Fixed

- Translation `--dry-run` and `--prompt-preview` no longer rewrite bundle files
- Translation failures now exit non-zero instead of silently succeeding
- String extractor no longer truncates concatenated values to just the first literal
- Qwen model stamps (`qwen*_local`) now correctly count as high-quality translations
- Translation engine no longer auto-starts Ollama or pulls models without being asked
- Do-not-translate brand list now includes Drift, VS Code, Flutter, Dart, Marketplace, Logcat, and Ollama
- `OLLAMA_HOST` values without a URL scheme no longer cause connection failures
- Provenance files no longer accumulate orphan records for deleted keys
- Interrupted translation writes no longer leave unignored `.tmp` files in the `l10n/` tree

### Internal

- New `verify:locale-set` gate ensures the expected 10 locale files are present (missing or unexpected files fail the build)
- New `verify:nls-token-parity` gate checks that code spans and brand names survive in translated manifest values
- Localization verify scripts now run during `vscode:prepublish` and in the pre-commit hook
- Publish orchestrator now blocks on locale gaps by default (use `--allow-l10n-gaps` to override)

---

## [9.9.0]

A friendly one-time nudge to leave a rating on the Marketplace, with options to put it off or never see it again. [log](https://github.com/saropa/saropa-log-capture/blob/v9.9.0/CHANGELOG.md) · [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#v9-9-0)

### Added

- One-time "please rate" toast after enough activations — links to the VS Code Marketplace review page, with "Not now" (defers) and "Don't Ask Again" options

---

## [9.8.3]

Removed a false "previous extension is still installed" warning that appeared on every startup. [log](https://github.com/saropa/saropa-log-capture/blob/v9.8.3/CHANGELOG.md) · [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#v9-8-3)

### Fixed

- The startup warning "The previous "Saropa Log Capture" extension is still installed. Uninstall it" no longer appears. The extension ID did not change in the rename, so the check found the running extension itself and warned every user about a conflict that did not exist

---

## [9.8.2]

More accurate translations of technical terms like "signal", "marker", and "capture" in non-English languages. [log](https://github.com/saropa/saropa-log-capture/blob/v9.8.2/CHANGELOG.md) · [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#v9-8-2)

### Fixed

- Removed "Saropa Lints" from brand shielding — wrong product name left over from the pipeline port
- Added domain term glossary to Qwen translation prompts so words like "signal", "marker", "capture", and "collection" translate with the correct software sense instead of their everyday meaning
- Display name reverted to "Saropa Log Capture" while the Marketplace releases the "Saropa Capture" reservation from the unpublished duplicate listing

---

## [9.8.1]

Packaging fix for the Saropa Capture rename. [log](https://github.com/saropa/saropa-log-capture/blob/v9.8.1/CHANGELOG.md) · [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#v9-8-1)

### Fixed

- Extension ID stays `saropa.saropa-log-capture` so updates reach existing installs; the 9.8.0 note that the ID changed to `saropa.saropa-capture` no longer applies. Deep links, the walkthrough, diagnostics, and gist footers now use the real ID from one shared constant. Display name and UI strings remain "Saropa Capture"

### Added

- Build-time guard (`verify:no-old-name`) that fails on any leftover old-name string outside an allowlist of historical and migration files

---

## [9.8.0]

Saropa Log Capture is now Saropa Capture. Your existing settings and keybindings keep working. [log](https://github.com/saropa/saropa-log-capture/blob/v9.8.0/CHANGELOG.md) · [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#v9-8-0)

### Changed

- Renamed the product from "Saropa Log Capture" to "Saropa Capture" across the manifest, command titles, viewer screens and tabs, output channel, exports, walkthrough, localization files, scripts, and docs
- Short-form "Log Capture" is now "Saropa Capture" everywhere (walkthrough title, API docs, panel text); the product name is a no-translate brand token in every locale, and the walkthrough title in all 10 locales was corrected to keep it verbatim
- Extension ID is now `saropa.saropa-capture`; settings and command IDs now use the `saropaCapture.` prefix. Prior releases remain listed as "Saropa Log Capture" in the changelog history

### Added

- Settings migration: on first activation, any explicitly set `saropaLogCapture.*` value (user, workspace, and workspace-folder scope) is copied to the matching `saropaCapture.*` key unless that key is already set. Old entries are left in place; a one-time notice reports how many were copied
- Old command IDs (`saropaLogCapture.*`) stay registered as aliases of the new commands, so existing keybindings, tasks, and other extensions that call them keep working

### Notes

- Because the extension ID changed, VS Code treats this as a new extension: install it from the marketplace and uninstall the old one. Per-extension stored state (last-used preset, panel sizes, dismissed banners) starts fresh; log files on disk are untouched
- Links of the form `vscode://saropa.saropa-log-capture/...` only open if the old extension is still installed; new links use `vscode://saropa.saropa-capture/...`
- The GitHub repository URL is unchanged until the repository itself is renamed

---

## [9.7.0]

Closed four security scanner findings — two dependency vulnerabilities and two defensive regex fixes. No user-facing behavior change. [log](https://github.com/saropa/saropa-log-capture/blob/v9.7.0/CHANGELOG.md) · [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#v9-7-0)

### Security

- Override `minimatch` (≥7.0.0) to ≥11.0.1 — fixes CVE-2026-118764 (DoS via globparts amplification, medium severity). Only affects dev tooling; npm-run-all's 3.x stays untouched
- Override `serialize-javascript` to ≥7.1.3 — fixes CVE-2026-115897 (XSS via unescaped `</script` in serialized function body, low severity). Transitive via mocha
- Fixed HTML script-tag regex to match malformed closing tags (CodeQL `js/bad-tag-filter`). The `</script\s*>` pattern could miss variants like `</script \n attr>` — replaced with `</script[^>]*>` in script extraction across the flow-map self-check and test harnesses.

---

## [9.6.0]

"Open Log" from an error notification, and the log position screenshots are pinned to, now land on the right line even while the app is logging heavily. [log](https://github.com/saropa/saropa-log-capture/blob/v9.6.0/CHANGELOG.md) · [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#v9-6-0)

### Changed

- PLAN 120: "Explain with AI" prompts now open with an untrusted-data notice telling the model that captured log, stack, HTTP and terminal text is evidence only and must never be followed as instructions (prompt-injection framing). When the surrounding-context window is cut short by the start or end of the session, the prompt now says so instead of silently presenting a partial window as complete. Both are always on; redaction is unchanged

### Fixed

- Bug 048: HTML, CSV, JSON, JSONL and Grafana Loki exports now redact bearer/Authorization tokens, query-string secrets and user-home paths from log content and annotations, controlled by the new `saropaLogCapture.export.redactSensitiveData` setting (on by default). Previously only bug reports and AI context were redacted. Also fixes `Authorization: Bearer <token>` leaving the token in place everywhere redaction is used

- The log line number carried to "Open Log" in the error snackbar and to screenshot capture's flow-map position was read immediately after `appendLine`, which only *enqueues* the write. Under any queue backlog it pointed earlier in the file than the line actually was, and across a file split it named the part the line had already rotated out of — the same drift that once attached screenshots to the wrong screen, which `physicalLineCount` was introduced to eliminate. The position is now reported from inside the write queue, once the line has really reached the file
- A captured line is no longer announced to the viewer until it has been written, so a line dropped because the write stream died, the session was cleared, or capture was paused before the queue reached it can no longer appear in the viewer while being absent from the saved file (extends bug_011's viewer/file agreement from the pause flag to the write queue)
- The Session Viewer's "first error" prompt could point at background Android system logcat noise (e.g. `E/SurfaceFlinger`, `E/libc`) instead of the app's own error, since any `E`/`F`/`A`-level logcat line counted as "first error" regardless of which process emitted it. It now prefers the first app-code (Flutter/Dart) error, only falling back to a `device-other` line when the log has no app-code error at all. The curated device-critical tags (`AndroidRuntime`, `ActivityManager`, `ART`, `lowmemorykiller`, …) are *not* demoted — a FATAL EXCEPTION or an ANR kill is exactly the line to jump to, the same rule screenshot capture already applies
- The same prompt is trimmed from 5 buttons (Focus / Copy / Bookmark / Ignore / Dismiss) to 2 (Focus / Dismiss) — Copy, Bookmark, and Ignore for that line were already one right-click away in the viewer, so carrying them as separate toast buttons was redundant clutter
- Hardened 20 CodeQL-flagged spots across markdown/HTML generation and CI: incomplete escaping in generated markdown and regexes, single-pass HTML tag stripping that overlapping tags could survive, an attribute-breakout gap in the flow-map panel's label escaping, a catastrophic-backtracking regex in log line analysis, and missing least-privilege `permissions:` on two CI jobs
- Two bug-report table builders (`formatEnvironment`, `formatDevEnvSection`) were escaping neither key nor value; quick-export and code-quality report rows were escaping text meant for a markdown code span with the plain-cell escaper, which rendered literal backslashes instead of being processed — fixed with a code-span-aware escaper
- With Saropa Drift Advisor installed, opening a project that doesn't use Drift (or an empty window) no longer shows "Drift Advisor is installed but has not shared any data yet", and no longer triggers Advisor's "Could not write the diagnostics mirror" warning. When a real Drift project is missing Advisor's data, the notice is now shown once per workspace instead of once ever, so dismissing it in one project no longer hides it in the next (bug_047)

### Internal

- Re-pinned `@types/vscode` to `^1.105.0` to match the `engines.vscode` floor. A dependency bump had raised it to `^1.137.0`, which `verify:engine-types-match` (added in 9.4.1 for exactly this) rejects and `vsce` refuses to package — the same failure 9.4.1 fixed, reintroduced. A later grouped Dependabot bump raised it again to `^1.146.0`, failing CI on main and on every open Dependabot PR; the lockfile now resolves 1.105.0 (so typechecking runs against the engine-floor API, not a newer one) and `.github/dependabot.yml` ignores `@types/vscode` so it is bumped only by hand alongside `engines.vscode`
- `scripts/publish.py` prerequisites no longer report Node.js as missing when it is installed but not visible: well-known install dirs (Homebrew, `/usr/local`, nvm, fnm, Volta, asdf, mise, Windows Node dirs) are appended to `PATH`, and a broken `node` earlier on `PATH` (e.g. a Homebrew build with missing dylibs) is skipped in favour of the first one that runs. The failure message now shows the searched `PATH` and an install hint
- `scripts/publish.py` global npm package step (`yo`, `generator-code`) no longer fails with EACCES when the npm global prefix is root-owned (e.g. `/usr/local` from the official Node installer): it retries with a user-owned `~/.npm-global` prefix, adds its `bin` to `PATH`, detects packages installed there on later runs, and trims npm's stack trace in failure output

---

## [9.5.0]

A sibling extension can now bracket a command run with two log markers and ask what errors, warnings, or performance signals changed in between. [log](https://github.com/saropa/saropa-log-capture/blob/v9.5.0/CHANGELOG.md) · [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#v9-5-0)

### Added

- PLAN 119: `insertMarker()` now returns an opaque marker id (`string | undefined`) instead of `void`. Added `getSignalDelta(sinceMarkerId, untilMarkerId?)` to the public API so a sibling extension (e.g. Saropa Workspace's command catalog) can bracket a command run with two markers and ask what error/warning/perf signals newly appeared or stopped recurring in that window, without duplicating Log Capture's own signal detection (`plans/history/2026.09/2026.09.17/119_plan-run-scoped-signal-correlation-api.md`)

### Changed

- **Public API `apiVersion` is now `2`.** Calling code is unaffected — a function whose return type widened from `void` still satisfies every existing call site. Code that *implements* `SaropaLogCaptureApi` (a sibling's test double or adapter) does need updating: `insertMarker` must now return `string | undefined`, and `getSignalDelta` is a required member. A sibling built against v2 types running against a v1 host should guard both with `api.apiVersion >= 2`
- The line scanners (`scanLinesForFingerprints` / `scanLinesForWarningFingerprints` / `scanLinesForPerfFingerprints`) take an optional `LineScanOptions` to lift their per-call fingerprint-count and line-count caps. Session-end callers are unchanged; the caps exist for presentation and are wrong for a caller that diffs two scans

### Fixed

- PLAN 119: `insertMarker()` recorded the marker's log position at the moment it was *called* rather than when the marker was actually written. Because `appendMarker` only enqueues, every line still sitting in the append queue fell on the wrong side of the `getSignalDelta` boundary — and if the queue split the file first, the recorded part number named a file the marker was never written to. The position is now reported from inside the write queue
- PLAN 119: `getSignalDelta`'s `resolvedSignals` compared the marker window against the entire preceding session, so any signal that merely failed to repeat inside a short window read as "resolved" — a bracketed command that logged nothing reported the session's whole signal set as fixed by it. It now compares against an equal-length run of log ending at the marker, and an empty window resolves nothing
- PLAN 119: the signal diff ran over the scanners' top-30-by-frequency presentation lists, so a signal that occurred before the marker but ranked below that cut was missing from the "before" set and reported as newly introduced. The diff now runs over the complete fingerprint set, and past the scanners' line caps (5,000 for perf) as well
- PLAN 119: reading a marker window from a large log part threw `RangeError: Maximum call stack size exceeded` — spread-apply is bounded by the call stack, and a single part can exceed it at the default `maxLines` of 100,000 since that setting excludes header/DAP/marker lines from its count. Reads are now iterative and bounded, per-part reads honor a 25 MiB ceiling, and history is read backwards from the marker so it no longer walks an entire session to discard most of it
- PLAN 119: `getSignalDelta` accepted two marker ids from different capture sessions and applied one session's file offsets to the other's files; it now returns `undefined`. A marker whose write never reached the log no longer yields an id at all, and the marker registry is capped instead of growing for the lifetime of the extension host
- PLAN 119: an unreadable log part (permissions, a truncated read) was silently indistinguishable from a part that does not exist, quietly shortening the window; only a genuine "not found" is silent now, and the end-of-session probe steps over a gap in the part sequence the same way an explicit window read already did

---

## [9.4.2]

New compile gates for safer defaults and publish pipeline now runs unattended. [log](https://github.com/saropa/saropa-log-capture/blob/v9.4.2/CHANGELOG.md) · [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#v9-4-2)

### Changed

- Added `verify:safe-setting-defaults` compile gate to catch destructive settings (delete, remove, purge, etc.) that default to `true`; supports `--fix` to auto-correct — prevents a repeat of bug_021 where `deleteOriginals` shipped enabled by default

### Fixed

- Corrected the `flutterCrashLogs.deleteOriginals` changelog entry — the `package.json` schema default was already fixed in 9.4.0 (commit `d347a16d`); the prior entry incorrectly said it was still `true`

### Internal

- `scripts/publish.py`: added `--non-interactive` flag for unattended runs (CI, SSH, Claude) — closes stdin and implies `--yes --no-logo --auto-install --on-test-fail stop`
- `scripts/publish.py`: added `--log-file [PATH]` flag to tee all output (ANSI-stripped) to a file for remote monitoring; omit path for auto-timestamped log in `reports/`

## [9.4.1]

Fixed packaging failure and added a compile gate to prevent it recurring. [log](https://github.com/saropa/saropa-log-capture/blob/v9.4.1/CHANGELOG.md) · [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#v9-4-1)

### Internal

- Fixed `vsce package` failure caused by `@types/vscode` (`^1.134.0`) being newer than `engines.vscode` (`^1.105.0`); pinned `@types/vscode` to `^1.105.0` to match the engine floor
- Added `verify:engine-types-match` compile gate to catch `@types/vscode` vs `engines.vscode` mismatches before they reach the VSIX packaging step; supports `--fix` to auto-correct `package.json`
- Added `pre-commit` git hook that runs the engine-types-match check when `package.json` is staged
- Added advisory `verify:types-api-ceiling` script that warns when the installed `@types/vscode` version exposes APIs newer than `engines.vscode` — does not block the build, surfaces the gap for manual review

---

## [9.4.0]

Massive stability and security sweep — dozens of long-standing bugs squashed, secret redaction hardened, dead features cleaned out, and multi-panel viewer support added. [log](https://github.com/saropa/saropa-log-capture/blob/v9.4.0/CHANGELOG.md) · [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#v9-4-0)

### Security

- Fixed bug 003: bug reports and "Explain with AI" leaked unredacted secrets and absolute file paths. `redact.ts` now matches forward-slash and `vscode://file/` path forms, not just backslash paths; `formatBugReport()` and `formatReportFile()` run a final redaction pass over the fully assembled markdown (closing leaks from raw full-output/selected-text sections and markdown links, not just the header); and the AI data-send consent dialog is now wired into the root-cause hypotheses explain path (it was previously only gated on the line-explain path)
- Added workspace trust gate for integration settings and replaced shell-string interpolation with argument arrays in build/CI, Docker, Linux-log, and Windows-event-log providers

### Removed

- Removed non-functional "Explain with AI" button from analysis panel
- Removed non-functional `deemphasizeFrameworkLevels` setting
- Removed non-functional GitHub Issue and Handoff bug report variants
- Removed dead `rescanTags`, `showTimeline`, and `compareWithMarked` commands (bug_006); removed the now-unreachable `msg.noSessionMarked` l10n key left behind when `compareWithMarked` was deleted, and added a working "Mark for Comparison" context-menu entry point without re-adding the deleted command (bug_014)
- Follow-up cleanup after bugs 005/009/029: removed the now-unreachable `viewer.analysis.aiUnavailable` l10n key left behind when the "Explain with AI" button was deleted (bug_005); deleted the unused `report-variant-runner.ts` and `report-file-variants.ts` modules — no command called into them, so they shipped as dead scaffolding rather than a working feature (bug_009); deleted the dead `bindExportModalKeyboardHandlers()` function, whose Escape/Tab-trap listeners were never wired up because `initExportModal()` duplicated them inline instead of calling it (bug_029)

### Fixed

- Fixed bug 020 follow-up: the `viewer.session.scanFailed` l10n key added by the original fix was never synced into `l10n/bundle.l10n.json`, so `vt()` looked it up and silently fell back to raw English — the base bundle now carries the identity entry alongside the source string
- Fixed bug 028 follow-up: stack trace headers born while Trouble Mode was active were still hardcoded to the class/scope-filter fix's pattern minus Trouble Mode itself, so a new header flashed visible for one `recalcHeights()` pass before Trouble Mode hid it — `tryIngestStackLine()` now computes `calcTroubleFiltered()` at header birth the same way `computeLineBirthHeight()` already does for regular lines, and stamps the header's own `troubleFiltered` flag so `calcItemHeightBase()` respects it on the next recalc too
- Fixed bug 025 follow-up: pinned lines and annotations are keyed by `allLines` index the same as the fixed trim-time re-indexing, but nothing reset them on a full log switch — the `clear` webview message handler now clears `pinnedIndices` and `annotations` alongside the selection-state reset it already did, so a pin/annotation from the previous file can no longer reappear on an unrelated row of the newly opened one
- Fixed bug 011 follow-up: the keyboard bookmark shortcut (`bookmark` action in `viewer-script-keyboard.ts`) still stored the viewer's `allLines` array index instead of the file's `sourceLineNo`, so a bookmark set with the keyboard could resolve to the wrong row after any trim/filter change even though the right-click "Bookmark" menu action was already fixed — both entry points now key off `sourceLineNo` consistently
- Fixed bug 015 follow-up: `openSignal`, `openSqlHistoryForFingerprint`, and `refreshRecurringSignals` posted to the log viewer without waiting for a closed/cold `WebviewView` to resolve, silently dropping the message — `openSignal`'s duplicated inline poll is replaced with the shared `ensureWebviewReadyOrWarn()` gate, `openSqlHistoryForFingerprint` now uses the same gate, and the automatic post-capture `refreshRecurringSignals` refresh uses the silent `ensureWebviewReady()` variant so a closed viewer doesn't pop a warning toast on every capture
- Fixed bug 016 follow-up: bulk delete (`handleDeleteCommand` in `delete-command.ts`) was the one deletion path not calling `cleanupDeletedSessionMetadata()`, orphaning metadata and search-index entries for every file removed through the bulk quick pick — it now shares the same cleanup call as the single-file delete and empty-trash paths
- Fixed bug 033: export timestamps mislabeled a local wall-clock time as UTC (`Z` suffix) and mixed a UTC date header with a local time-of-day, giving lines the wrong date near local midnight in any non-UTC timezone; `buildFullTimestamp()` now uses the session-start date's local calendar day (no `Z` suffix) and tracks a per-export `RolloverState` that detects a decreasing time-of-day between consecutive lines to advance the date across midnight, so long-running sessions that cross one or more local midnights get the correct date on every line
- Fixed bug 046: deleting a log left its `.screenshots/` PNGs and `.screenshots.json` index behind forever, growing disk usage unbounded — sidecar cleanup is now wired into `cleanupDeletedSessionMetadata()`, the single choke point every physical-delete path (single-file delete, bulk delete, empty trash) already shares, so no call site needed a separate patch
- Fixed bug 017 follow-up: `resetAllSettings` already skipped workspace-scope updates without a workspace and used `Promise.allSettled` so one rejected setting couldn't abort the rest, but it still showed the generic success toast even when some updates failed, silently hiding a partial reset — a failed reset now shows a warning with the failed/total counts instead
- Restored walkthrough markdown files to `media/walkthrough/` (the only copy now — the stray `plans/walkthrough/` copy that never shipped is gone), refreshed their stale "sidebar viewer" and keyboard-shortcut content, and added a `verify:walkthrough-media` compile gate so a future move can't silently ship an empty walkthrough step again
- Fixed Crashlytics OAuth scope to match Play Developer Reporting API
- Fixed bug 010: adb logcat and other streaming integrations wrote lines straight to the log file via `logSession.appendLine` and never called `broadcastLine`, so the sidebar/viewer only showed logcat output after a reload and line listeners (file watchers, screenshot triggers, API callbacks) never saw it live — `makeStreamingWriteLine()` in `session-lifecycle-init.ts` now pairs every `appendLine` with a `broadcastLine` call, `broadcastLine` is threaded through `InitSessionParams`, and `session-manager-start.ts` supplies the same callback the DAP output path already used
- Paused capture no longer shows lines in viewer that are absent from the saved file
- Clarified `maxLogFiles` setting description to accurately reflect trash-only behavior
- Commands that require a session context now show guidance instead of silently doing nothing
- Reset All Settings no longer fails when no workspace is open
- Deleting a session now cleans up metadata and search index entries
- Debug output is no longer routed to wrong session in multi-root workspaces
- Fixed bug 034 follow-up: a folder-B debug session starting within 5s (race guard) or 30s (recent-child fallback) of folder-A's session start could still get its output permanently aliased to folder A's log file, even though routing itself was already fixed — `getSingleRecentOwnerSession()` and `getMostRecentOwnerSessionId()` now refuse to alias across workspace folders
- Analysis panel now respects user-configured level detection settings
- Fixed exported log timestamps using inconsistent UTC/local time mix
- Fixed signal report l10n overwrite and template ID mismatch
- Fixed bug 022 follow-up: `collectBurstSignals()` and `collectRootCauseHintBundleEmbedded()` still re-scanned the entire `allLines` array on every batch after the general-signal collector was fixed — both now track their own incremental scan cursor (reset on session change and on the same buffer-trim shrink guard as the general collector), so a batch only walks the lines appended since the previous call
- Fixed bug 030: three sources of false positives in the Signals panel — (1) the burst/silence-burst collector now suppresses a burst when any of its lines match a Gradle/Xcode/Flutter build-or-launch marker (`BUILD SUCCESSFUL`, `Running Gradle task`, `Launching lib/main.dart`, etc.), so a cold-start build no longer fires a HIGH-confidence "possible UI freeze" hint on every run; (2) the ANR risk cache in `signal-host-collectors.ts` now keys on file URI **and** byte size instead of URI alone, so an ANR appearing mid-session after the initial cache fill is picked up on the next check instead of returning a stale/undefined result until the session is reopened
- Fixed bug 031: the signal report's screenshot strip inlined every thumbnail as base64 (up to 3 thumbnails + a 2-image diff pair, 10 MB cap each) into the section HTML, which was then re-persisted whole via `setState` on every `sectionReady` event — thumbnails now resolve through `webview.asWebviewUri()` instead, cutting persisted webview state from tens of MB to a handful of resource references; the before/after diff pair stays base64-inlined because its change-heat overlay reads pixels off a `<canvas>`, which needs a same-origin/data-URI source
- Fixed bug 036: clicking a Signals-panel hypothesis report no longer counts the generated `.md` report toward `maxLogFiles` retention — `readTrackedFiles`/`readTrackedFilesStreaming` (`config-file-utils.ts`) now skip the `reports/` subdirectory entirely during the recursive scan, so real session logs can't be evicted just because a user clicked through report hypotheses
- Fixed Vitals panel interval continuing after panel is closed
- Fixed off-by-one line index in "Open Error Analysis": the 1-based `sourceLineNo` sent by the viewer is now converted to a 0-based index before frame extraction, so the correct line is analyzed instead of the one after it
- Toggle capture now writes to user settings instead of workspace settings
- Status bar click now opens log in the viewer instead of as raw text
- AI features now require explicit opt-in instead of being silently enabled
- GitHub token is now cleared on 401 responses with re-auth prompt
- Fixed bug 044 follow-up: the 401 handler was wired into the share/upload path but not the Gist import path — `importFromGist()` now clears a stale token and offers re-auth on a non-OK Gist API response too; added a manual `saropaLogCapture.clearGitHubToken` command for a user-initiated re-auth (e.g. switching GitHub accounts) instead of only reacting to a failed request
- Fixed bug 043: `verify:list-commands` only checked that the generated command reference matched `package.json` — a command registered in `src/` with no `contributes.commands` entry (invisible in the Command Palette) went undetected; the check now also verifies both directions between the manifest and every `registerCommand()` call in `src/`
- Verified bug 041 items 1 and 3 (Flutter widget-exception banner lines no longer break stack-frame extraction; adb resolution now falls back to `ANDROID_HOME`/`ANDROID_SDK_ROOT` when not on PATH) — both were already fixed prior to this pass
- Capture commands now show feedback when no session is active
- Stack trace headers now respect active filters on arrival
- Fixed stale "Prev/Next" reference in capture diagnostic message
- Walkthrough and first-error dialog no longer interrupt active debug sessions
- Logcat process is now stopped before queue drain to prevent write-after-close errors
- Four commands are now visible in the Command Palette (Refresh Vitals, Refresh Recurring Signals, Open Settings, Open Changelog)
- Log viewer: pins, annotations, and selection state now stay aligned after viewer line trimming
- Scanner line cap prevents unbounded memory growth in analysis passes
- Redact sensitive values from AI context and bug report payloads
- Webview-ready gate prevents commands from firing before viewer is initialized
- Root-cause hint SQL builder no longer injects unchecked identifiers
- Repeat-collapse counters reset correctly across session switches
- Source-line stamps in goto-line and viewer messages use consistent format
- Regression detector and recurring-signal handler guard against empty input
- Export HTML/script now escapes user content to prevent XSS in exported reports
- Pattern extractor guards against malformed log input
- Log session timestamp and tracker output handle missing/trailing newlines
- Removed false deduplication claim from README (feature was never wired in)
- Broadcaster skips expensive HTML build when all viewer panels are hidden
- Fixed bug 035 follow-up: corrected a misleading comment in `ViewerBroadcaster.addLine()` claiming hidden targets "get raw data queued via addLine" — a hidden-viewer line is dropped, not queued for later delivery
- Signal reports now write to a `reports/` subdirectory so they no longer evict session logs via `maxLogFiles` retention
- Flutter widget exception `═══` banners no longer break stack frame extraction in bug reports
- adb screenshot now falls back to `ANDROID_HOME`/`ANDROID_SDK_ROOT` when adb is not on PATH
- Annotated log lines no longer cause cumulative scroll drift; adding or reloading annotations now rebuilds row heights before the viewport re-renders (bug_027)
- Fixed bug 004 follow-up: the first-error notification's `detail` option only renders for modal dialogs — once the dialog became non-modal, the error line text was silently dropped instead of shown; the line text is now folded into the primary message so it still reaches the user

### Changed

- README: fix activity bar → panel, captureAll default true, Compare Sessions → Compare Logs, VS Code ^1.105.0, 10 locales, footer version
- ARCHITECTURE: fix dead INTEGRATION_API.md link, split session-lifecycle.ts → -init/-finalize
- CONTRIBUTING: publish script path (scripts/publish.py), coverage tool (nyc), 300-line rule clarification
- ISSUE_REPORT_GUIDE (renamed from BUG_REPORT_GUIDE): fix stale bugs/history/ path and ROADMAP references, add a feature-request template, and correct the bug template's Status/Severity headings and Problem/Proposed Fix sections to match the 46 filed bug reports on disk
- Changed the `flutterCrashLogs.deleteOriginals` default to `false` in both the `package.json` setting schema and the code-level fallback, so fresh installs no longer delete crash logs without explicit opt-in (bug_021)
- Session history and viewer broadcaster now support multiple viewer panels

### Internal

- Fixed `vsce package` failure caused by `@types/vscode` (`^1.134.0`) being newer than `engines.vscode` (`^1.105.0`); pinned `@types/vscode` to `^1.105.0` to match the engine floor
- New advisory `verify:script-position-proxies` script flags `src/test/**/*.test.ts` assertions that locate webview-script code by string position (`indexOf()` ordering comparisons, fixed-offset `.slice()` windows) instead of structure — the failure class behind the extraction/pause-gate test breakages fixed earlier this cycle; prints a copy-pasteable occurrence-count guard suggestion for each finding, heuristic-based, not wired into `npm run compile`
- Archived 45 fixed bug reports from `bugs/` to `plans/history/2026.09/2026.09.03/`; repointed stale `bugs/bug_*.md` references in MASTER_PLAN, plan 114, and the issue report guide
- Fixed publish script hanging at `vsce login` overwrite prompt on Windows — `logout` first so the PAT prompt appears directly without the interactive y/N confirmation that stdin can't reach through the cmd.exe → npx chain; added `VSCE_PAT` env / `.env` support to bypass interactive login entirely (mirrors `OVSX_PAT`)


---

## [9.3.12]

Copying an error or warning block from the log viewer now reports the line numbers it's actually at, and pulls in a bit of surrounding context. [log](https://github.com/saropa/saropa-log-capture/blob/v9.3.12/CHANGELOG.md) · [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#v9-3-12)

### Fixed

- Log viewer: **Copy Error/Warning** and **Copy Error/Warning JSON** reported line numbers that undercounted by the length of the session header block — the JSON payload's `lineStart`/`lineEnd` and the "Copied lines L-H" toast now use the same header-aware line number the gutter and screenshot matching already rely on

### Changed

- Log viewer: **Copy Error/Warning** and **Copy Error/Warning JSON** now include the same surrounding-context lines (`saropaLogCapture.copyContextLines`, default 3) that **Copy with source** already adds — the reported severity still reflects only the actual fault, not the neighboring context

---

## [9.3.11]

Three flow-map regressions from 9.3.10 are fixed: diagram zoom (wheel and every toolbar button) stopped responding, the screenshot lightbox's zoom still jumped, and screenshots could attach to the wrong screen. [log](https://github.com/saropa/saropa-log-capture/blob/v9.3.11/CHANGELOG.md) · [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#v9-3-11)

### Fixed

- Flow map: diagram zoom (mouse wheel, the +/− buttons, Reset view, Arrange by time, Export as SVG, Center the fault, and the pop-out button) works again — a stray unescaped character broke the script that wires all of them
- Flow map: zooming a screenshot in the lightbox no longer resizes and re-centers the whole dialog on every scroll tick — the picture now zooms inside a box that stays a fixed size, so the point under the cursor actually stays there
- Flow map: the lightbox's previous/next buttons no longer mix the activity-timeline captures and the screen-visit-table captures into one navigation set
- Screenshots: fixed the root cause of captures attaching to the wrong screen in the flow map — the position recorded for a capture now counts every line actually written to the log (including the session header and diagnostic lines), instead of a counter that only tracked lines toward the file-split threshold and silently undercounted from the very first line
- Flow map: a screen label carrying leftover ANSI color codes now matches its screenshot the same way a clean label does, instead of failing to pair silently
- Flow map: the screenshot lightbox's zoom lock now also accounts for the facts grid and nav bar's own width, not just the picture's — a wide caption or path could previously force the dialog wider than the locked zoom box after it opened
- Log capture: the line position recorded for a log-split's continuation header is now counted, instead of leaving a small gap right after any split configured with a non-default max-lines/max-size/silence-timeout rule
- "Open Log" from an error notification, and manual screenshot capture, now use the same corrected line-position counter the flow map's screenshot-mismatch fix introduced, instead of the older counter that could point a few lines early
- Log capture: a session configured with a max-lines split rule no longer degenerates into one file per line after the first split — the threshold now resets per file part the way its own description ("split file after this many lines") always said it would, instead of a counter that never reset and re-triggered a split on every single line once first crossed

### Internal

- A developer-only self-check runs at activation, re-verifying the flow map's five generated webview scripts are valid JavaScript and logging a warning to the "Saropa Log Capture" output channel if one isn't — the same check the test suite runs, but against the actual build, so a bug like the v9.3.10 zoom regression is visible without a live debugging session first

---

## [9.3.10]

Flow map diagrams can now be rearranged by hand or laid out along a time axis, exported as a standalone SVG, and screenshots turn up wherever a moment is listed; the screenshot lightbox got a working zoom and prev/next buttons. [log](https://github.com/saropa/saropa-log-capture/blob/v9.3.10/CHANGELOG.md) · [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#v9-3-10)

### Added

- Flow map: diagram cards can be dragged into any arrangement — every arrow, dwell label and return curve follows the card live, so two screens can be put side by side without the diagram coming apart. The Reset view button returns to the automatic layout
- Flow map: an **Arrange by time** toolbar button lays the cards out along a wall-clock axis instead of by graph depth, so horizontal distance becomes elapsed time and near-simultaneous screens stack into a column. Reset view clears it along with any hand-dragged cards
- Flow map: an **Export diagram as SVG** toolbar button saves the diagram exactly as it looks — including any hand rearrangement or by-time layout — as a standalone file for a bug report or a PR. Screenshot thumbnails are left out of the export (their preview only loads inside the panel), and the save confirmation says how many were left out
- Flow map: the screenshot lightbox has previous/next buttons and arrow-key navigation, stepping through the captures on whichever surface it was opened from
- Flow map: the activity timeline shows a small capture under each stretch of the session that has one, clickable straight into the lightbox
- Flow map: the screen-visit table shows each screen's capture in its own row, clickable straight into the lightbox. The column only appears when the session captured something

### Fixed

- Flow map: zooming a screenshot in the lightbox no longer makes the image jump around — the picture now scrolls inside its own box, so the point under the cursor stays put and the left edge of a zoomed capture is reachable
- Flow map: the executive summary fills the width of its column instead of wrapping short in the middle of it
- Flow map: the session-info list splits into two pairs of columns when the detail column is dragged wide enough to hold them
- Flow map: **Center the fault** now scrolls to where a dragged or time-arranged crash card actually is, instead of where the automatic layout first placed it
- Flow map: a screen entered well before every other lane on the by-time layout no longer inflates the row height of lanes that hold nothing but short cards

### Changed

- Screenshots: **Skip Near-Duplicate Screenshots** now defaults to on. It only skips a capture whose picture matches a recent one on the same screen; error, warning and manually-requested captures are never skipped, and an unreadable capture is always kept. Anyone who never touched this setting sees a one-time notice explaining the change, with a shortcut to the setting

### Internal

- Flow map: consolidated five identical HTML/XML-escaping helpers (one per rendering module) into a single shared function
- Flow map: split the graph builder's crash- and issue-attachment logic into its own module to bring the builder back under the project's 300-line file limit
- Flow map: the crash/issue-attachment module's shared state is now typed narrower than the full graph-walk state, so it can no longer read or write walk-only fields it has no business touching
- l10n: fixed translation script re-translating verified-identical keys every run, causing a garbled-reset → re-translate cycle and phantom "gaps" on 100%-complete locales
- l10n: registered "Zoom"/"Commit"/"File"/"Debug {0}" as verified-identical for the locales already manually confirmed, stopping the deterministic translation-engine errors that recurred on every run
- l10n: translation audit/coverage tables no longer use red for gap and quality-signal counts — red is reserved for actual runtime errors
- New advisory `verify:changelog-maintenance` script flags CHANGELOG bullets that read as internal tooling (l10n pipeline, design-token migrations, compile gates, file splits) but sit outside a Maintenance block; heuristic keyword match, not wired into `npm run compile`

---

## [9.3.9]

Introduces a new Diagnose Screenshot Capture command, smart near-duplicate screenshot filtering, side-by-side screen comparisons in the flow map lightbox, and major performance fixes that keep reports lightweight. [log](https://github.com/saropa/saropa-log-capture/blob/v9.3.9/CHANGELOG.md) · [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#v9-3-9)

### Added

- The Diagnose Screenshot Capture report lines up its values in a column computed from the labels, so adding a row cannot quietly misalign the rest
- Screenshot settings are resolved in one place, so the Diagnose Screenshot Capture report shows the values capture is really using — including any clamping of a hand-edited value — rather than reading the settings a second time
- New command **Diagnose Screenshot Capture**: reports the settings in force, whether a debug session's VM Service is known, captures kept and skipped (in this process and on disk), and the log, capture-directory and sidecar paths — so the state of the capture pipeline can be asked for rather than pieced together from output-channel lines that scrolled past
- Flow map: the Screenshots gallery reports how many near-duplicate captures were skipped for that log, so the setting's effect is visible in the report it affects rather than only in the output channel
- Screenshots: an optional **Skip Near-Duplicate Screenshots** setting (off by default) drops a capture whose picture matches a recent one. The phone's status bar is left out of the comparison, so two shots of the same screen that differ only by the clock count as the same picture; error, warning and manual captures are never skipped, and every skip is written to the output channel with its similarity. On a real seven-capture session it removed two duplicates and kept both fault captures
- Flow map: any screen captured more than once can be compared in the screenshot lightbox — two captures side by side with their clocks, stepping through the rest of that screen's set
- Flow map: a screen can also be compared against another session — the lightbox lists recent sessions that captured the same screen, so "what did this look like yesterday" is one click

### Fixed

- Flow map: a screen with a very large number of crashes now wraps them into further columns instead of one column that grows off the bottom of the report
- Flow map: the two report columns size their scroll area from the actual header height, so a wrapped toolbar no longer pushes the bottom of each column out of reach
- Flow map: screenshot thumbnails on the diagram cards rendered as empty frames — captures are now referenced from disk instead of being embedded in the panel, which drops a screenshot-heavy report from megabytes of markup to a few kilobytes and lets each capture load on its own
- Flow map: a short session no longer fans out across the screen — terminal crash cards stack in a column beside the walk rather than sitting side by side in it, and any genuinely wide row of sibling screens wraps instead of widening the canvas (a real four-step session measured 1272px wide before, 456px after)
- Flow map: diagram card thumbnails render again — the diagram's own node coloring was being painted over the top of every screenshot
- Flow map: the diagram and the detail column each scroll on their own, so a long issue table no longer drags the diagram off the screen
- Log viewer: the screenshot preview popover shows the full path of the capture it is previewing, not just the filename
- Flow map: the screenshot lightbox shows the capture's filename with a one-click copy of its full path, and the image can be zoomed by scrolling over it or with a zoom slider (which overrides fit-to-window; the fit button returns)
- Flow map: a screenshot that has been moved or deleted since the report was built now says so in its frame, instead of showing a broken-image placeholder
- Screenshots: a screenshot record with an unrecognized trigger is now rejected when the sidecar is read, instead of reaching the gallery and the diagram as an untinted mystery capture
- Flow map: the capture-count badge on a diagram card keeps its contrast over any severity tint, and hovering a card thumbnail now says which capture is on show and what triggered it
### Internal

**l10n pipeline**

- 25 untranslated trouble-chart legend and flow-map strings filled across 10 locales (DB, Debug, TODO, Screenshot, Trigger); all locales now at 100% coverage
- `is_acronym_only` now recognizes acronym + placeholder patterns (e.g. "DB {0}", "TODO {0}") so they classify as identity instead of untranslated gaps
- `fill-identity` action (menu 8 / `--run-mode fill-identity`) stamps provenance on EN-COPY bundle entries that match any forced-identity criterion; scans bundles directly with dry-run preview and confirmation prompt in interactive mode
- `ACRONYM_ONLY_STRINGS` expanded with "APP" and "FW" (analysis badge labels with garbled MT output)
- Garbled acronym translations (NLLB hallucinations for short inputs like "APP", "FW") are now automatically reset to identity during `run_sync` — no manual cleanup needed

**Build gates**

- New `verify:acronym-coverage` compile gate asserts every acronym-only source string in `strings-*.ts` is registered in `ACRONYM_ONLY_STRINGS`; includes minimum-count assertion and overlap check between the acronym set and the uppercase-words exclusion list

---

## [9.3.8]

Introduces quality-of-life improvements to the Logs panel by collapsing older logs and simplifying severity counts to reduce visual clutter. Trouble Mode also gains an auto-activation setting, customizable severity filters, and a new quick-jump button to locate initial errors faster. The flow map now reads like a storyboard — captured screenshots appear on the diagram cards themselves, and any screenshot opens full size in a lightbox. [log](https://github.com/saropa/saropa-log-capture/blob/v9.3.8/CHANGELOG.md) · [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#v9-3-8)

### Added

- Logs panel: older day groups now collapse by default — only today's group starts expanded; clicking a heading still toggles, and explicit expand/collapse persists across reloads (plan 001 part A)
- Logs panel: non-latest, non-active rows now show a single neutral line-count pill instead of the full severity breakdown — click the pill to expand inline; a "Collapse counts" toggle in Display options controls the behavior (plan 001 part B)
- Logs panel: "Expand all" / "Collapse all" buttons in the Display submenu to open or close all day groups at once; buttons auto-hide when day headings are off (plan 001)
- Trouble chart: "First error" button in the header jumps to the first error after app start
- Setting `troubleMode.openOnLoad`: auto-activate Trouble Mode when a log opens; suppresses the smart bookmark modal since Trouble Mode already surfaces errors
- Setting `troubleMode.levels`: choose which severity levels survive the Trouble Mode filter (default: error, warning, performance); changes apply live without reopening the log
- Command palette: "Trouble Mode — Errors Only" and "Trouble Mode — Reset Levels" for quick preset switching
- Trouble chart: bars and legend now dynamically bucket all configured severity levels instead of only error/warning/performance; chart rebuilds when `troubleMode.levels` changes
- Flow map: screens that were captured now show the screenshot on the diagram card itself, with a count pill when a screen was captured more than once
- Flow map: clicking any screenshot — a diagram card's thumbnail or a gallery figure — opens a lightbox with the capture at full size plus its screen, capture time, trigger, and a clickable log line
- Flow map: the pop-out diagram carries the same screenshot thumbnails as the report
- Flow map: a screen captured several times shows the capture that faulted — error first, then warning — instead of whichever came first, and the count pill takes that severity's tint

### Changed

- Flow map: diagram nodes are now portrait "storyboard" cards (168px wide) instead of 236px landscape boxes, so a screenshot fits on the card at a recognizable size and more sibling screens fit per row
- Flow map: the report now bounds embedded screenshots by total size (6 MB of image data) as well as count (12), and skips any single capture larger than the whole budget — a high-DPI screenshot can no longer freeze the panel it is embedded in
- Flow map: the screenshot lightbox keeps keyboard focus inside itself and returns focus to the thumbnail that opened it

- Trouble Mode preset commands fall back to global config when no workspace is open
- Trouble chart "todo" swatch changed from amber (#ffc107) to green (#8bc34a) for better contrast with the warning swatch

### Fixed

- Logs panel: stale day keys in `collapsedDays` are pruned when the session list changes so the persisted map does not grow unboundedly; skipped on option-toggle re-renders (plan 001)
- Logs panel: "Expand all" / "Collapse all" now cover all session dates including paginated pages, not just the currently rendered DOM subset (plan 001)

- Smart bookmark modal no longer fires on pre-launch device backlog errors; skipped pre-launch error count is logged to the output channel (bug_002)

### Internal

- Trouble Mode level constants (valid set + defaults) consolidated into a single source of truth (`trouble-level-constants.ts`) shared by config reader, load handler, and webview initialisation
- New `verify:trouble-levels` compile gate asserts `package.json` enum/default match the shared constants AND every valid level has a matching chart legend l10n key
- First-error scan extracted to `viewer-trouble-chart-first-error.ts` (chart file was over the 300-line limit)

---

## [9.3.7]

Flutter profile mode now captures screenshots on crash, alongside inline log image references, on-demand capture tools, diagnostic self-tests, and smart flow map breadcrumb suggestions. [log](https://github.com/saropa/saropa-log-capture/blob/v9.3.7/CHANGELOG.md) · [saropa.com](https://saropa.com/developers/saropa-log-capture/changelog/#v9-3-7)

### Added

- Flow map: when a log has no recognized navigation breadcrumbs, the diagram area now suggests custom rules built from the log's own repeated line shapes, addable in one click — arrow-separated lines (`Navigated -> Home`) are recognized alongside colon-separated ones, and a short capture holding a single navigation-worded line is offered too

### Fixed

- Flow map: a suggested breadcrumb rule now reproduces its source line verbatim, so the rule matches the lines it was derived from (an arrow-separated suggestion previously generated a rule that matched nothing), and adding one falls back to user settings when no workspace folder is open instead of failing
- Session Display menu: the Reverse toggle showed its raw l10n key (`viewer.session.toggleReverse.text`) instead of a label — added the missing `.text` string
- Flow map: a log with no navigation breadcrumbs (for example a logcat-only capture) no longer renders a silent blank diagram — the zero-node layout produced an invalid negative-height SVG; the diagram area now explains what the flow map needs, and the zoom toolbar and glyph legend are hidden when there is no diagram to control
- Screenshots now capture in profile-mode Flutter runs: profile builds emit no console exception banners (the previous only trigger source), so live app crashes from the device log (`E/AndroidRuntime: FATAL EXCEPTION`) now trigger a capture — while the days-old crashes the device replays from its buffer at every session start, and routine warning-level system chatter, never do. Live-vs-replayed is judged entirely on the device's own clock, so it works whatever timezone the phone is set to
- The output channel now announces "capture pipeline armed" with the running version at startup (confirms the installed build has the feature) and warns once when an app error passes with no VM Service address known, so an idle capture pipeline is never silent
- Each captured screenshot is now recorded as a line in the log itself, right beside the error that caused it — so screenshots are visible when reading or sharing a log, not just as files in a folder
- A capture count pill sits with the open log's name in the banner as well as the toolbar, so a log you are reading shows how many screenshots it holds; clicking either opens the gallery
- New "capture now" button in the viewer toolbar takes a screenshot on demand. It appears only while a live debug session is being viewed — there is nothing to photograph in a saved log, so the button is absent there rather than present and dead
- Every Flutter debug session now records a screenshot self-test in its log and the output channel — whether capture is on, which triggers are armed, the adb version, and the attached device (or plainly "adb NOT FOUND" / "NO DEVICE attached"). A log that captured nothing now explains why on its own, without a live investigation
- Japanese and Korean "Sev" column header fixed from sound transliterations to meaning (重度, 심각)

### Internal

**l10n pipeline**

- 29 manual translations filled across 9 locales (EN-COPY audit gaps from engine swap)
- German loanwords (Commit, Detail, Version) kept as-is and added to verified-identical allow-list
- Audit auto-suppresses EN-COPY entries with manual provenance (no code change needed for true cognates)
- l10n key verification now catches dynamic key families via four layers: literal keys, `@l10n-expand` JSDoc tags (cross-file, paren-balanced arg parsing, escape-aware, multi-line tags), `@l10n-family` catalog annotations, and a template-pattern fallback — a missing suffix in any family fails the compile gate; out-of-bounds arg indices emit ERROR (stale tag), non-literal args emit WARN

---

## [Historical Changes]

For all older versions see [CHANGELOG_ARCHIVE.md](./CHANGELOG_ARCHIVE.md).
