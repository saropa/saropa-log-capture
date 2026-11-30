# Bug 148 — 10 symbolic keys are defined twice across registries with no check

Hub ID: `saropa_log_capture_duplicate_symbolic_keys.md`
Full report: `d:\src\saropa_translate\bugs\qa_queue\saropa_log_capture_duplicate_symbolic_keys.md`

Translation/localization defect found by the saropa_translate configuration audit of 2026-11-29. Details, evidence and status are kept only in the hub report above.

## Assessment (2026-11-30)

**Not a bug in this project.** All 10 keys are intentionally dual-registered:

- `viewer.logFile.*` (8 keys): host-side `t()` in `viewer-log-file-modal.ts` + webview `tr()` in `viewer-log-banner.ts`
- `viewer.perf.notRecorded`, `viewer.perf.none`: host-side `t()` in `viewer-performance-panel.ts` + webview `vt()` in `viewer-performance-session-tab.ts`

Host strings (`strings-viewer-d.ts`) resolve at build time via `t()`. Webview strings (`strings-webview.ts`, `strings-webview-c.ts`) are serialized into the `__VT` client map for `vt()`/`tr()`. Removing either copy breaks the UI.

The real issue is saropa_translate's `l10n_bundle_audit.py` using `dict.update` to merge registries, which silently collapses intentional host/webview overlap. Fix belongs in saropa_translate.

A possible future improvement: a `verify:l10n-key-collision` build gate that checks for duplicate symbolic keys across `strings-*.ts` registries, with an allowlist for intentional host/webview mirrors.
