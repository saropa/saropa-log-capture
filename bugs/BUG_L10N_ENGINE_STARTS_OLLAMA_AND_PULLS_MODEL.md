# BUG (localization): Engine runs ollama serve and ollama pull by itself on first use

Filed by saropa_translate, the translation hub (ruling D35). The full report, its evidence and
its status live there; this file only points at it.

- Hub ID: `saropa_log_capture_engine_starts_ollama_and_pulls_model`
- Full report: https://github.com/saropa/saropa_translate/blob/main/bugs/saropa_log_capture_engine_starts_ollama_and_pulls_model.md
  (on the PC: `D:\src\saropa_translate\bugs\saropa_log_capture_engine_starts_ollama_and_pulls_model.md`)
- File: `scripts/modules/verify/l10n_qwen_engine.py` (`_ensure_ready`, lines ~180-240) in `saropa-log-capture`
- Locales: all
- Severity: Medium

## Summary

A translation run starts the daemon and downloads a multi-GB model with no confirmation. Both should need an explicit answer.

Source: `reports/config_audit_2026-11-29.md` section 3 (saropa-log-capture), finding #11.

Status is kept only in the full report. When this is fixed here, add the fixing commit to the
full report so the hub can close it.
