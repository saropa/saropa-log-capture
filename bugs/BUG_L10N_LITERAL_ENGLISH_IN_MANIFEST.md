# BUG (localization): 190 manifest title, description and label lines are literal English

Filed by saropa_translate, the translation hub (ruling D35). The full report, its evidence and
its status live there; this file only points at it.

- Hub ID: `saropa_log_capture_literal_english_in_manifest`
- Full report: https://github.com/saropa/saropa_translate/blob/main/bugs/saropa_log_capture_literal_english_in_manifest.md
  (on the PC: `D:\src\saropa_translate\bugs\saropa_log_capture_literal_english_in_manifest.md`)
- File: `package.json` (e.g. lines ~379, ~384, ~389, ~394, ~3098-3106) in `saropa-log-capture`
- Locales: all 10
- Severity: Medium

## Summary

These values are not `%key%` references, so no locale can translate them, `verify-nls` and the coverage report cannot see them, and coverage is overstated.

Source: `reports/config_audit_2026-11-29.md` section 3 (saropa-log-capture), finding #8.

Status is kept only in the full report. When this is fixed here, add the fixing commit to the
full report so the hub can close it.
