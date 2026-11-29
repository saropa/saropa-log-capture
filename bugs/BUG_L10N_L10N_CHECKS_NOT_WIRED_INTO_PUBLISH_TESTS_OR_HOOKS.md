# BUG (localization): Localization checks are left out of the publish compile, the Python test runs and the git hooks

Filed by saropa_translate, the translation hub (ruling D35). The full report, its evidence and
its status live there; this file only points at it.

- Hub ID: `saropa_log_capture_l10n_checks_not_wired_into_publish_tests_or_hooks`
- Full report: https://github.com/saropa/saropa_translate/blob/main/bugs/saropa_log_capture_l10n_checks_not_wired_into_publish_tests_or_hooks.md
  (on the PC: `D:\src\saropa_translate\bugs\saropa_log_capture_l10n_checks_not_wired_into_publish_tests_or_hooks.md`)
- File: `package.json` (lines ~3435, ~3438, ~3445); `scripts/modules/publish/orchestrator.py` (~201-217); `scripts/git-hooks/pre-commit` in `saropa-log-capture`
- Locales: all 10
- Severity: Medium

## Summary

Three audit findings with one cause: the l10n checks are wired into only one path.

- Audit #5 (medium): the publish compile (`npm run package`, `vscode:prepublish`) omits `verify-nls`, `verify:nls-coverage` and `verify:l10n-keys`; they run through `compile`/`pretest` only, so `--skip-tests` or choosing skip bypasses them.
- Audit #10 (medium): the 6 Python l10n test files are not run by `npm test`, CI or publish.
- Audit #17 (low): the only pre-commit hook checks engine and types versions, and hooks need a manual `npm run install:hooks`.

Source: `reports/config_audit_2026-11-29.md` section 3 (saropa-log-capture), finding #5, #10, #17.

Status is kept only in the full report. When this is fixed here, add the fixing commit to the
full report so the hub can close it.
