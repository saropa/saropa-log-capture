# BUG (localization): 10 symbolic keys are defined twice across registries with no check

Filed by saropa_translate, the translation hub (ruling D35). The full report, its evidence and
its status live there; this file only points at it.

- Hub ID: `saropa_log_capture_duplicate_symbolic_keys`
- Full report: https://github.com/saropa/saropa_translate/blob/main/bugs/saropa_log_capture_duplicate_symbolic_keys.md
  (on the PC: `D:\src\saropa_translate\bugs\saropa_log_capture_duplicate_symbolic_keys.md`)
- File: `src/l10n/strings-viewer-d.ts` (lines ~48-55, ~135, ~138); `strings-webview.ts` (~259-266); `strings-webview-c.ts` (~40-41) in `saropa-log-capture`
- Locales: all
- Severity: Low

## Summary

The values are identical today. A later edit to one copy is silently overridden by merge order.

Source: `reports/config_audit_2026-11-29.md` section 3 (saropa-log-capture), finding #21.

Status is kept only in the full report. When this is fixed here, add the fixing commit to the
full report so the hub can close it.
