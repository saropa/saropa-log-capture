# BUG (localization): String extractor keeps only the first literal of a concatenated value

Filed by saropa_translate, the translation hub (ruling D35). The full report, its evidence and
its status live there; this file only points at it.

- Hub ID: `saropa_log_capture_concatenated_value_truncated`
- Full report: https://github.com/saropa/saropa_translate/blob/main/bugs/saropa_log_capture_concatenated_value_truncated.md
  (on the PC: `D:\src\saropa_translate\bugs\saropa_log_capture_concatenated_value_truncated.md`)
- File: `scripts/modules/verify/l10n_bundle_audit.py` (lines ~96-135); `src/l10n/strings-flow-map.ts` (~123-124) in `saropa-log-capture`
- Locales: all 10
- Severity: High

## Summary

`flowMap.legendTip` has a truncated bundle key, so the full runtime string matches no key and shows English. The audit uses the same extractor and does not detect it. A recount found 1 concatenated value out of 2,587 definitions.

Source: `reports/config_audit_2026-11-29.md` section 3 (saropa-log-capture), finding #1.

Status is kept only in the full report. When this is fixed here, add the fixing commit to the
full report so the hub can close it.
