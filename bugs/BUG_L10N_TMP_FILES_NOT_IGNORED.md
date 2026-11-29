# BUG (localization): Interrupted bundle writes leave l10n/*.tmp files that no ignore file excludes

Filed by saropa_translate, the translation hub (ruling D35). The full report, its evidence and
its status live there; this file only points at it.

- Hub ID: `saropa_log_capture_tmp_files_not_ignored`
- Full report: https://github.com/saropa/saropa_translate/blob/main/bugs/saropa_log_capture_tmp_files_not_ignored.md
  (on the PC: `D:\src\saropa_translate\bugs\saropa_log_capture_tmp_files_not_ignored.md`)
- File: `scripts/modules/verify/l10n_translator.py` (`_save_bundle`, line ~88); `.vscodeignore`; `.gitignore` in `saropa-log-capture`
- Locales: all
- Severity: Low

## Summary

A leftover `bundle.l10n.<locale>.tmp` can be committed or packaged.

Source: `reports/config_audit_2026-11-29.md` section 3 (saropa-log-capture), finding #19.

Status is kept only in the full report. When this is fixed here, add the fixing commit to the
full report so the hub can close it.
