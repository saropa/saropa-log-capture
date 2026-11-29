# BUG (localization): Six walkthrough markdown pages use fixed English paths

Filed by saropa_translate, the translation hub (ruling D35). The full report, its evidence and
its status live there; this file only points at it.

- Hub ID: `saropa_log_capture_walkthrough_pages_english_only`
- Full report: https://github.com/saropa/saropa_translate/blob/main/bugs/saropa_log_capture_walkthrough_pages_english_only.md
  (on the PC: `D:\src\saropa_translate\bugs\saropa_log_capture_walkthrough_pages_english_only.md`)
- File: `package.json` (lines ~3280-3326) in `saropa-log-capture`
- Locales: all 10
- Severity: Low

## Summary

The walkthrough `markdown` entries point at single English files, so every display language gets English pages.

Source: `reports/config_audit_2026-11-29.md` section 3 (saropa-log-capture), finding #14.

Status is kept only in the full report. When this is fixed here, add the fixing commit to the
full report so the hub can close it.
