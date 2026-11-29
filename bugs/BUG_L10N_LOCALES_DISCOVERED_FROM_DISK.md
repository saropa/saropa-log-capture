# BUG (localization): verify-nls and the bundle audit discover locales from disk, so a deleted locale passes

Filed by saropa_translate, the translation hub (ruling D35). The full report, its evidence and
its status live there; this file only points at it.

- Hub ID: `saropa_log_capture_locales_discovered_from_disk`
- Full report: https://github.com/saropa/saropa_translate/blob/main/bugs/saropa_log_capture_locales_discovered_from_disk.md
  (on the PC: `D:\src\saropa_translate\bugs\saropa_log_capture_locales_discovered_from_disk.md`)
- File: `scripts/modules/verify/verify-nls.js` (line ~21); `l10n_translator.py` (~681); `l10n_bundle_audit.py` (~242) in `saropa-log-capture`
- Locales: all 10
- Severity: Low

## Summary

Deleting a locale file passes every gate except the nls coverage-data check. There is no expected locale list.

Source: `reports/config_audit_2026-11-29.md` section 3 (saropa-log-capture), finding #16.

Status is kept only in the full report. When this is fixed here, add the fixing commit to the
full report so the hub can close it.
