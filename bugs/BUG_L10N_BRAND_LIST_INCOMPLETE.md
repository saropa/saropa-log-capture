# BUG (localization): Do-not-translate list omits Drift, VS Code, Flutter, Dart, Marketplace and Logcat

Filed by saropa_translate, the translation hub (ruling D35). The full report, its evidence and
its status live there; this file only points at it.

- Hub ID: `saropa_log_capture_brand_list_incomplete`
- Full report: https://github.com/saropa/saropa_translate/blob/main/bugs/saropa_log_capture_brand_list_incomplete.md
  (on the PC: `D:\src\saropa_translate\bugs\saropa_log_capture_brand_list_incomplete.md`)
- File: `scripts/modules/verify/l10n_brands.py` (`BRAND_TOKENS`, line ~98); `l10n_qwen_engine.py` (`_TERM_GLOSSARY`) in `saropa-log-capture`
- Locales: all 10
- Severity: Medium

## Summary

English strings containing these names: Drift 22, VS Code 6, Flutter 6, Dart 5, Marketplace 4, Logcat 1. `BRAND_TOKENS`, the prompt glossary and `plans/guides/terminology.md` are separate lists, and no brand check covers the nls files.

Source: `reports/config_audit_2026-11-29.md` section 3 (saropa-log-capture), finding #12.

Status is kept only in the full report. When this is fixed here, add the fixing commit to the
full report so the hub can close it.
