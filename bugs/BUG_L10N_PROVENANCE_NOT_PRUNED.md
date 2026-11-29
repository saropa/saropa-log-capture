# BUG (localization): Provenance files keep records for keys that are gone from the bundles

Filed by saropa_translate, the translation hub (ruling D35). The full report, its evidence and
its status live there; this file only points at it.

- Hub ID: `saropa_log_capture_provenance_not_pruned`
- Full report: https://github.com/saropa/saropa_translate/blob/main/bugs/saropa_log_capture_provenance_not_pruned.md
  (on the PC: `D:\src\saropa_translate\bugs\saropa_log_capture_provenance_not_pruned.md`)
- File: `scripts/modules/verify/l10n_translator.py` (`_finalize_locale`, line ~395); `l10n/provenance/*.json` in `saropa-log-capture`
- Locales: all 10
- Severity: Low

## Summary

Each provenance file has 24 records for keys no longer in its bundle. Pruning touches bundles only.

Source: `reports/config_audit_2026-11-29.md` section 3 (saropa-log-capture), finding #20.

Status is kept only in the full report. When this is fixed here, add the fixing commit to the
full report so the hub can close it.
