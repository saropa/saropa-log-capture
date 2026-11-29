# BUG (localization): --dry-run and --prompt-preview still run sync, which rewrites bundles

Filed by saropa_translate, the translation hub (ruling D35). The full report, its evidence and
its status live there; this file only points at it.

- Hub ID: `saropa_log_capture_dry_run_still_writes_bundles`
- Full report: https://github.com/saropa/saropa_translate/blob/main/bugs/saropa_log_capture_dry_run_still_writes_bundles.md
  (on the PC: `D:\src\saropa_translate\bugs\saropa_log_capture_dry_run_still_writes_bundles.md`)
- File: `scripts/modules/verify/l10n_cli.py` (lines ~334-342); `l10n_actions.py` (~39-88) in `saropa-log-capture`
- Locales: all 10
- Severity: High

## Summary

`--dry-run` and `--prompt-preview` (and `--run-mode sync --dry-run`) call `run_sync()` with no flag. It rewrites the English bundle and resets "garbled" locale values to English stamped `manual`. A dry run should write nothing.

Source: `reports/config_audit_2026-11-29.md` section 3 (saropa-log-capture), finding #3.

Status is kept only in the full report. When this is fixed here, add the fixing commit to the
full report so the hub can close it.
