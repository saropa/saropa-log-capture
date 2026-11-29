# BUG (localization): Translation failures exit 0

Filed by saropa_translate, the translation hub (ruling D35). The full report, its evidence and
its status live there; this file only points at it.

- Hub ID: `saropa_log_capture_translation_failure_exits_zero`
- Full report: https://github.com/saropa/saropa_translate/blob/main/bugs/saropa_log_capture_translation_failure_exits_zero.md
  (on the PC: `D:\src\saropa_translate\bugs\saropa_log_capture_translation_failure_exits_zero.md`)
- File: `scripts/modules/verify/l10n_translator.py` (line ~488); `l10n_actions.py` (~210); `l10n_cli.py` (~332-350) in `saropa-log-capture`
- Locales: all
- Severity: Medium

## Summary

When the engine is unavailable, `translate_locale` returns zero counts, and per-string errors or a circuit-breaker abort are not turned into an exit code. A caller sees success.

Source: `reports/config_audit_2026-11-29.md` section 3 (saropa-log-capture), finding #4.

Status is kept only in the full report. When this is fixed here, add the fixing commit to the
full report so the hub can close it.
