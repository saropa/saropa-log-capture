# BUG (localization): Localization guide describes an NLLB/Google pipeline that does not exist

Filed by saropa_translate, the translation hub (ruling D35). The full report, its evidence and
its status live there; this file only points at it.

- Hub ID: `saropa_log_capture_localization_guide_describes_wrong_pipeline`
- Full report: https://github.com/saropa/saropa_translate/blob/main/bugs/saropa_log_capture_localization_guide_describes_wrong_pipeline.md
  (on the PC: `D:\src\saropa_translate\bugs\saropa_log_capture_localization_guide_describes_wrong_pipeline.md`)
- File: `plans/guides/localization.md` (lines ~28, ~207, ~229, ~243, ~253, ~340, ~359, ~415, ~419) in `saropa-log-capture`
- Locales: all
- Severity: Medium

## Summary

The guide, which the project instructions say to read first, describes `l10n_nllb_engine.py`, `<B0>` sentinels and `nllb` as high quality, and gives counts of 487 and 1,608 against 546 and 2,253 actual. The pipeline is Qwen.

Source: `reports/config_audit_2026-11-29.md` section 3 (saropa-log-capture), finding #9.

Status is kept only in the full report. When this is fixed here, add the fixing commit to the
full report so the hub can close it.
