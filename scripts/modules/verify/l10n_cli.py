# -*- coding: utf-8 -*-
"""Command surface for the l10n translation pipeline.

Two entry paths, both thin over ``l10n_actions``:

  - ``interactive_menu()`` — TTY flow: show the audit, present the numbered
    action menu with a context-aware default, dispatch the choice.
  - ``run_non_interactive()`` — ``--run-mode`` flow for CI / scripted use.

Keeping the menu and arg parsing here lets ``translate_l10n.py`` stay a thin
launcher (UTF-8 setup + pick interactive vs not).
"""

import argparse
import sys
from pathlib import Path

from modules.verify.l10n_actions import (
    run_fill_identity,
    run_sync,
    run_translate,
    write_report_and_offer_export,
)
from modules.verify.l10n_quality_audit import (
    print_quality_report,
    run_quality_audit,
)
from modules.verify.l10n_audit_display import print_audit, print_untranslated_detail
from modules.verify.l10n_bundle_audit import (
    AuditResult,
    run_audit,
    write_audit_report,
)
from modules.verify.l10n_console import cyan, green, header, red, yellow
from modules.verify.l10n_translator import (
    get_translation_locales,
    import_gap_file,
    set_sentence_mode,
)


# ── Interactive menu ───────────────────────────────────────────


def prompt_locale_codes() -> list[str] | None:
    """Ask for comma-separated locale codes. Returns the list, or None to cancel."""
    available = get_translation_locales()
    print(f"\n  Available locales: {cyan(', '.join(available))}")
    try:
        raw = input("  Enter locales (comma-separated): ").strip()
    except (EOFError, KeyboardInterrupt):
        print()
        return None
    if not raw:
        return None
    codes = [c.strip() for c in raw.split(",") if c.strip()]
    invalid = [c for c in codes if c not in set(available)]
    if invalid:
        print(red(f"  Unknown locale(s): {', '.join(invalid)}"))
        return None
    return codes


def _resolve_menu_default(audit: AuditResult) -> tuple[str, str]:
    """Pick the menu default + hint from what the audit found needs doing."""
    has_english_issues = bool(audit.missing_from_bundle or audit.orphan_in_bundle)
    has_low_quality = any(lc.low_quality_count > 0 for lc in audit.locale_coverage)
    if has_english_issues and audit.has_gaps:
        return "3", "sync + translate gaps"
    if has_english_issues:
        return "2", "sync"
    if audit.has_gaps:
        return "3", "translate gaps"
    # No gaps left — point at upgrading the weak/untracked translations.
    if has_low_quality:
        return "5", "upgrade low-quality"
    return "1", "nothing to do"


def _print_menu() -> None:
    """Print the action menu."""
    header("Actions")
    print("  1  Audit only (already shown above)")
    print("  2  Sync English bundle (add missing, remove orphans)")
    print("  3  Sync + translate GAPS — all locales")
    print("  4  Sync + translate GAPS — specific locales")
    print("  5  Sync + upgrade LOW-QUALITY → Qwen — all locales")
    print("  6  Sync + upgrade LOW-QUALITY → Qwen — specific locales")
    print("  7  Round-trip quality audit (samples translations, needs Qwen)")
    print("  8  Fill identity gaps (mark acronym+placeholder EN-COPYs as manual)")
    print("  0  Exit")


def _sync_translate_reaudit(
    locales_to_translate: list[str] | None, scope: str = "gaps",
) -> int:
    """Sync, optionally translate under ``scope``, then re-audit and offer export.

    ``locales_to_translate`` is None for sync-only (menu option 2); a list for
    the gaps (3/4) and low-quality upgrade (5/6) options.
    """
    run_sync()
    if locales_to_translate is not None:
        run_translate(locales_to_translate, scope=scope)
    final = run_audit()
    print()
    print_audit(final)
    write_report_and_offer_export(final)
    return 0


def interactive_menu() -> int:
    """Show the audit, then prompt for an action. Returns the exit code."""
    audit = run_audit()
    print_audit(audit)
    _print_menu()
    default, hint = _resolve_menu_default(audit)
    try:
        raw = input(f"\n  Choice [{default}] ({hint}): ").strip()
    except (EOFError, KeyboardInterrupt):
        print()
        return 2

    choice = raw or default
    if choice == "0":
        return 0
    if choice == "1":
        # Audit already printed above; just persist it and offer the export.
        write_report_and_offer_export(audit)
        return 0
    if choice == "2":
        return _sync_translate_reaudit(None)
    if choice == "3":
        return _sync_translate_reaudit(get_translation_locales(), "gaps")
    if choice in ("4", "6"):
        codes = prompt_locale_codes()
        if not codes:
            print(yellow("  Cancelled."))
            return 2
        scope = "gaps" if choice == "4" else "low_quality"
        return _sync_translate_reaudit(codes, scope)
    if choice == "5":
        return _sync_translate_reaudit(get_translation_locales(), "low_quality")
    if choice == "7":
        return _run_quality_audit()
    if choice == "8":
        return _run_fill_identity()
    print(red(f"  Unknown choice: {choice}"))
    return 1


def _run_fill_identity() -> int:
    """Preview identity gaps, confirm, apply, and re-audit."""
    if not run_fill_identity(dry_run=True):
        return 0
    try:
        go = input(f"\n  Apply? [y/N]: ").strip().lower()
    except (EOFError, KeyboardInterrupt):
        print()
        return 2
    if go != "y":
        print(yellow("  Cancelled."))
        return 0
    run_fill_identity()
    final = run_audit()
    print()
    print_audit(final)
    write_report_and_offer_export(final)
    return 0


def _run_quality_audit() -> int:
    """Run the round-trip quality audit from the interactive menu."""
    locales = get_translation_locales()
    try:
        raw = input(f"\n  Sample size per locale [20]: ").strip()
    except (EOFError, KeyboardInterrupt):
        print()
        return 2
    sample_size = int(raw) if raw.isdigit() and int(raw) > 0 else 20
    flagged = run_quality_audit(locales, sample_size=sample_size)
    print_quality_report(flagged)
    return 0


# ── Non-interactive (CI / --run-mode) ─────────────────────────


def _parse_args() -> argparse.Namespace:
    """Parse CLI args for the non-interactive flow."""
    p = argparse.ArgumentParser(
        description="l10n translation pipeline (non-interactive).",
    )
    p.add_argument(
        "--run-mode",
        choices=["audit", "sync", "translate", "fill-identity"],
        default="audit",
        help="Pipeline mode: audit, sync, translate, or fill-identity.",
    )
    p.add_argument(
        "--locales",
        type=str,
        default="",
        help="Comma-separated locale codes (default: all).",
    )
    p.add_argument(
        "--scope",
        choices=["gaps", "low_quality"],
        default="gaps",
        help=(
            "translate mode: 'gaps' (default) fills untranslated strings; "
            "'low_quality' re-translates existing low-quality / untracked "
            "strings with Qwen."
        ),
    )
    p.add_argument(
        "--dry-run",
        action="store_true",
        help="Preview without writing files.",
    )
    p.add_argument(
        "--prompt-preview",
        action="store_true",
        help=(
            "Print Qwen prompts to stderr for each string that would be "
            "translated, without calling Ollama. Useful for auditing prompt "
            "quality across locales before a full run."
        ),
    )
    p.add_argument(
        "--paragraph-mode",
        action="store_true",
        help=(
            "Translate each string as one whole paragraph. Default is "
            "sentence-by-sentence, which yields higher-quality output "
            "(engines handle single sentences better than long paragraphs)."
        ),
    )
    p.add_argument(
        "--verbose",
        action="store_true",
        help=(
            "Print per-string untranslated detail after the coverage table. "
            "Interactive mode always shows this; non-interactive suppresses "
            "it by default to keep CI output compact."
        ),
    )
    p.add_argument(
        "--import",
        dest="import_file",
        type=str,
        default="",
        help=(
            "Reassemble a filled sentence-level export (the *_l10n_failures_"
            "sentences.json written by a translate run) back into the locale "
            "bundles."
        ),
    )
    return p.parse_args()


def _run_import(path_str: str) -> int:
    """Reassemble a filled sentence-level failures export into the locale bundles."""
    path = Path(path_str)
    if not path.exists():
        print(red(f"  Import file not found: {path}"))
        return 1
    written, skipped, locales = import_gap_file(path)
    scope = ", ".join(locales) if locales else "none"
    print(f"  {green(f'Imported {written}')} string(s) into {len(locales)} locale(s): {scope}")
    if skipped:
        print(yellow(
            f"  {skipped} entry(ies) skipped — sentence count mismatch or a blank "
            "sentence; those keys were left untranslated. Re-fill and re-import."
        ))
    return 0


def _write_audit_report(audit: AuditResult) -> None:
    """Write the timestamped audit report.

    No gaps export: the fillable export a translator works from is the FAILURES
    export written by run_translate (the strings the engine could not produce).
    The audit report itself still carries the per-locale gap counts/entries for
    CI and diagnostics.
    """
    report_path = write_audit_report(audit)
    print(f"\n  Audit report: {cyan(str(report_path))}")


def _resolve_targets(args: argparse.Namespace) -> list[str] | None:
    """Resolve the translate target locales from --locales. None if any are invalid."""
    if not args.locales:
        return get_translation_locales()
    target = [c.strip() for c in args.locales.split(",") if c.strip()]
    available = set(get_translation_locales())
    invalid = [c for c in target if c not in available]
    if invalid:
        print(red(f"  Unknown locale(s): {', '.join(invalid)}"))
        print(f"  Available: {', '.join(sorted(available))}")
        return None
    return target


def run_non_interactive() -> int:
    """Parse args and run the requested mode. No prompts. Returns the exit code."""
    args = _parse_args()
    # Import is a standalone action — reassemble a filled gap export and stop,
    # without running an audit or translation pass.
    if args.import_file:
        return _run_import(args.import_file)
    # Sentence mode is the default; --paragraph-mode opts back into whole-string
    # translation. Set before any run_translate so the engine path sees it.
    set_sentence_mode(not args.paragraph_mode)
    audit = run_audit()
    print_audit(audit)

    if args.run_mode == "audit":
        _write_audit_report(audit)
        if args.verbose and audit.has_gaps:
            print_untranslated_detail(audit, max_entries=None)
        # Missing-from-bundle is a hard failure for CI; gaps alone are not.
        return 1 if audit.missing_from_bundle else 0

    if args.run_mode == "fill-identity":
        filled = run_fill_identity(dry_run=args.dry_run)
        if filled and not args.dry_run:
            final = run_audit()
            print()
            print_audit(final)
            _write_audit_report(final)
        return 0

    # Treat --prompt-preview as dry for the sync phase too — preview should
    # never write files (bug 132).
    sync_dry = args.dry_run or args.prompt_preview
    run_sync(dry_run=sync_dry)
    # Track whether the translate pass had errors (bug 133)
    translate_ok = True
    if args.run_mode == "translate":
        targets = _resolve_targets(args)
        if targets is None:
            return 1
        translate_ok = run_translate(
            targets, dry_run=args.dry_run,
            prompt_preview=args.prompt_preview, scope=args.scope,
        )

    final = run_audit()
    print()
    print_audit(final)
    _write_audit_report(final)
    if args.verbose and final.has_gaps:
        print_untranslated_detail(final, max_entries=None)
    # Exit non-zero when translation had errors so callers detect failure
    return 0 if translate_ok else 1
