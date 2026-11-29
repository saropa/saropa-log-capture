# BUG (localization): Manifest strings have no translation path

Filed by saropa_translate, the translation hub (ruling D35). The full report, its evidence and
its status live there; this file only points at it.

- Hub ID: `saropa_log_capture_manifest_has_no_translation_path`
- Full report: https://github.com/saropa/saropa_translate/blob/main/bugs/saropa_log_capture_manifest_has_no_translation_path.md
  (on the PC: `D:\src\saropa_translate\bugs\saropa_log_capture_manifest_has_no_translation_path.md`)
- File: `package.nls.<locale>.json`; `scripts/modules/fix/sync-nls-title-keys.js` in `saropa-log-capture`
- Locales: all 10
- Severity: Low

## Summary

From 368 (de) to 438 (pt-br) of 546 nls values equal English. No translation tool reads the nls files, and the helper `sync-nls-title-keys.js` is not an npm script.

Source: `reports/config_audit_2026-11-29.md` section 3 (saropa-log-capture), finding #15.

Status is kept only in the full report. When this is fixed here, add the fixing commit to the
full report so the hub can close it.
