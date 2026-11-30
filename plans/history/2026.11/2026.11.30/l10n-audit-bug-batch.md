# L10n audit bug batch — 15 fixes from saropa_translate QA

The saropa_translate configuration audit of 2026-11-29 filed 19 localization
defects against saropa-log-capture. Fifteen were resolved; four remain open.

## Finish Report (2026-11-30)

### Host notification localization (bug 141)

All 33 `vscode.window.showMessage` calls in `src/` that passed literal English
strings now go through `t()` with 31 new symbolic keys in `strings-b.ts`.
Files touched: `commands-export-helpers.ts`, `commands-external-logs.ts`,
`commands-session-groups.ts`, `commands-tools.ts`, `bug-report-panel.ts`,
`session-comparison.ts`, `recurring-handlers.ts`.

### Translation pipeline correctness (bugs 130–133, 139, 145, 147)

- String extractor now detects `+` concatenation before the single-literal branch (130).
- Qwen model stamps (`qwen*_local`) are recognized as high quality (131).
- `--dry-run` and `--prompt-preview` skip `run_sync()` so bundles stay untouched (132).
- `run_translate()` returns a bool; the CLI exits non-zero on translation errors (133).
- `_ensure_ready()` defaults to `auto_provision=False` — reports the command to run
  instead of auto-serving Ollama or pulling the model (139).
- `_normalize_ollama_host()` prepends `http://` when no scheme is present and maps
  `0.0.0.0` to `127.0.0.1` (145).
- `save_provenance()` accepts `canonical_keys` and prunes orphan records (147).

### Build gates and CI wiring (bugs 134–136, 144)

- `verify-nls`, `verify:nls-coverage`, and `verify:l10n-keys` added to the `package`
  npm script (runs during `vscode:prepublish`).
- Pre-commit hook expanded: runs `verify-nls.js` when NLS/manifest files are staged,
  `verify-l10n-keys.mjs` when l10n source/bundle files are staged.
- New `verify:locale-set` (`verify-locale-set.mjs`): declares the 10 expected locales
  and fails on missing or unexpected NLS/l10n bundle files.
- New `verify:nls-token-parity` (`verify-nls-token-parity.mjs`): checks that backtick
  code spans and brand names survive in translated manifest NLS values.
- Publish orchestrator now aborts on EOF/piped stdin for locale-gap prompts; new
  `--allow-l10n-gaps` CLI flag for explicit opt-in to ship with gaps.
- `has_gaps` counts orphan keys as gaps.

### Config and documentation (bugs 138, 140, 142, 146)

- Brand list in `l10n_brands.py` expanded: Drift, VS Code, Flutter, Dart, Marketplace,
  Logcat, Ollama, Mocha, plus multi-word brand patterns.
- `l10n/*.tmp` (recursive) added to `.gitignore` and `.vscodeignore`.
- `plans/guides/localization.md` rewritten: NLLB/Google references replaced with
  Qwen/Ollama, key counts updated (546 manifest / 2253 runtime), module table corrected,
  brand sentinel format updated, quality model updated.
- Walkthrough English-only paths documented as deliberate in the localization guide;
  to revisit when manifest coverage exceeds 80%.

### Bug 148 — Duplicate symbolic keys (reclassified)

The 10 keys flagged as duplicates exist intentionally in both host (`t()`) and webview
(`vt()`) registries. The real fix belongs in saropa_translate's `l10n_bundle_audit.py`
where `dict.update` does not understand the host/webview split. A warning was added to
`extract_all_source_strings()` to catch future divergence.

### Still open (4 bugs remain in `bugs/l10n/`)

| Bug | Issue |
|-----|-------|
| 137 | 190 literal English manifest strings need `%key%` NLS tokens — dedicated pass |
| 142 | Walkthrough markdown English-only — documented as deliberate |
| 143 | Manifest NLS has no translation path — needs pipeline infrastructure |
| 148 | Intentional duplicate keys — saropa_translate audit fix needed |
