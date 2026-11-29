# BUG (localization): Qwen output is stamped qwen3_8b_local but only qwen counts as high quality

Filed by saropa_translate, the translation hub (ruling D35). The full report, its evidence and
its status live there; this file only points at it.

- Hub ID: `saropa_log_capture_qwen_stamp_counts_as_low_quality`
- Full report: https://github.com/saropa/saropa_translate/blob/main/bugs/saropa_log_capture_qwen_stamp_counts_as_low_quality.md
  (on the PC: `D:\src\saropa_translate\bugs\saropa_log_capture_qwen_stamp_counts_as_low_quality.md`)
- File: `scripts/modules/verify/l10n_provenance.py` (lines ~35, ~48-51, ~72-85); `l10n_translator.py` (~354, ~537) in `saropa-log-capture`
- Locales: all 10
- Severity: High

## Summary

The stamp written for Qwen values is not in `HIGH_QUALITY_ENGINES`, and unknown names count as low. Every `low_quality` run re-translates all earlier Qwen output (de: 357 records).

Source: `reports/config_audit_2026-11-29.md` section 3 (saropa-log-capture), finding #2.

Status is kept only in the full report. When this is fixed here, add the fixing commit to the
full report so the hub can close it.
