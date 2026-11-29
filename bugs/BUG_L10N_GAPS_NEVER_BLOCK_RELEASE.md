# BUG (localization): Locale gaps never block a release

Filed by saropa_translate, the translation hub (ruling D35). The full report, its evidence and
its status live there; this file only points at it.

- Hub ID: `saropa_log_capture_gaps_never_block_release`
- Full report: https://github.com/saropa/saropa_translate/blob/main/bugs/saropa_log_capture_gaps_never_block_release.md
  (on the PC: `D:\src\saropa_translate\bugs\saropa_log_capture_gaps_never_block_release.md`)
- File: `scripts/modules/publish/orchestrator.py` (lines ~94-118, ~229-239); `scripts/modules/verify/l10n_bundle_audit.py` (~229, ~285) in `saropa-log-capture`
- Locales: all 10
- Severity: Medium

## Summary

The publish prompt offers ignore, and non-interactive stdin ignores automatically. All 10 bundles lack 3 current keys and carry 2 orphans; orphans are not counted as gaps.

Source: `reports/config_audit_2026-11-29.md` section 3 (saropa-log-capture), finding #6.

Status is kept only in the full report. When this is fixed here, add the fixing commit to the
full report so the hub can close it.
