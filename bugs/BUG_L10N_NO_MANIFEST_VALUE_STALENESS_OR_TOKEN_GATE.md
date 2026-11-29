# BUG (localization): No gate checks manifest values for staleness or token parity

Filed by saropa_translate, the translation hub (ruling D35). The full report, its evidence and
its status live there; this file only points at it.

- Hub ID: `saropa_log_capture_no_manifest_value_staleness_or_token_gate`
- Full report: https://github.com/saropa/saropa_translate/blob/main/bugs/saropa_log_capture_no_manifest_value_staleness_or_token_gate.md
  (on the PC: `D:\src\saropa_translate\bugs\saropa_log_capture_no_manifest_value_staleness_or_token_gate.md`)
- File: `scripts/modules/verify/verify-nls.js`; `package.nls.<locale>.json` (lines ~109, ~433) in `saropa-log-capture`
- Locales: all 10
- Severity: Medium

## Summary

In all 10 locales `config.severityKeywords.markdownDescription` lacks the backtick spans of the English value (en 8 backticks, locales 0), and `config.ai.enabled.description` lacks "GitHub Copilot Chat". Only key alignment is verified.

Source: `reports/config_audit_2026-11-29.md` section 3 (saropa-log-capture), finding #7.

Status is kept only in the full report. When this is fixed here, add the fixing commit to the
full report so the hub can close it.
