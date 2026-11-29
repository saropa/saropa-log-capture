# BUG (localization): 29 host notifications are hard-coded English and bypass t()

Filed by saropa_translate, the translation hub (ruling D35). The full report, its evidence and
its status live there; this file only points at it.

- Hub ID: `saropa_log_capture_host_notifications_hard_coded_english`
- Full report: https://github.com/saropa/saropa_translate/blob/main/bugs/saropa_log_capture_host_notifications_hard_coded_english.md
  (on the PC: `D:\src\saropa_translate\bugs\saropa_log_capture_host_notifications_hard_coded_english.md`)
- File: e.g. `src/commands-export-helpers.ts` (lines ~34, ~38, ~41); `src/commands-external-logs.ts` (~26) in `saropa-log-capture`
- Locales: all 10
- Severity: Low

## Summary

A recount found 29 `show*Message` calls under `src/` whose message is a literal.

Source: `reports/config_audit_2026-11-29.md` section 3 (saropa-log-capture), finding #13.

Status is kept only in the full report. When this is fixed here, add the fixing commit to the
full report so the hub can close it.
