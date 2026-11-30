# -*- coding: utf-8 -*-
"""Brand name protection for l10n translation.

Brand names must never be translated, transliterated, or phonetically
adapted. They appear verbatim in every locale. MT engines routinely
mangle them (e.g. "Saropa Capture" → "Saropa-Erfassung" in German,
"サロパキャプチャ" in Japanese, "Captura Saropa" in Spanish).

Two categories:
  - BRAND_ONLY: the entire English string IS brand name(s); the translation
    must equal the English. is_brand_only() returns True both for the explicit
    BRAND_ONLY_STRINGS set AND for any string made up of nothing but
    BRAND_TOKENS (e.g. "Crashlytics", "Docker", "Google"), so single-brand
    strings are never sent to the translator and never counted as untranslated.
  - BRAND_TOKENS: substrings that must appear verbatim inside longer
    translated strings. Used to validate translations and to shield
    brands from the MT engine via placeholder substitution.
"""

import re

# Explicit full strings that are brand-only but are NOT composed purely of
# BRAND_TOKENS, so is_brand_only()'s token derivation can't catch them on its
# own. Pure-token strings ("Crashlytics", "Docker", "Saropa Capture") do NOT
# need listing here — is_brand_only() derives them from BRAND_TOKENS.
BRAND_ONLY_STRINGS: frozenset[str] = frozenset({
    # Add multi-word brand combos where not all words are BRAND_TOKENS.
})

# Standalone technical acronyms/initialisms that are English in every locale.
# Judgement call (see is_acronym_only): only all-caps initialisms that are
# universally English in developer tooling. Deliberately EXCLUDED: abbreviations
# of translatable words (Dev, Perf, Ver) and log levels the project already
# translates (Error→Fehler, Warning→Warnung — so FATAL/Info/Debug stay
# translatable for consistency). Like brands, these are FORCED to English: the
# translator overwrites any prior translation so the label is uniform across
# locales (no mix of "OK" and "わかりました").
ACRONYM_ONLY_STRINGS: frozenset[str] = frozenset({
    "ANR",   # Android: Application Not Responding
    "APP",   # badge label: application code
    "DB",    # Database
    "FW",    # badge label: framework code
    "OK",    # universal confirm label
    "OS",    # Operating System
    "SQL",
    "TODO",  # source-code keyword
})

# Strings whose CORRECT translation in a SPECIFIC locale happens to equal the
# English source — verified by a human, so the audit stops counting them as
# "untranslated" (value == English).
#
# This is fundamentally different from brands/acronyms above, which are forced
# English in EVERY locale. These are per-locale coincidences: "Error" is correct
# Spanish but wrong German ("Fehler"); "Pause" is correct in de/fr but not
# Japanese. A global force-English set would mistranslate the locales that DO
# differ, so each entry names the exact locale it was checked against. Audit-only
# — the translator's publish path already leaves en-copy keys in place, so these
# are never re-sent to the translation engine.
#
# Add an entry ONLY after confirming the word is genuinely identical in that
# locale (a true cognate, loanword, proper noun, or abbreviation), not merely
# still-English-because-nobody-translated-it. Removing the wrong translation that
# silenced a real gap is far cheaper than shipping it.
VERIFIED_IDENTICAL: dict[str, frozenset[str]] = {
    "de": frozenset({
        "Commit", "Detail", "Export", "in {0}", "Filter…", "Ver", "Version",
        "Perf", "Info", "Audio", "Layout", "Trends", "Terminal", "Pause",
        "Git", "System", "Zoom",
    }),
    "es": frozenset({
        "local", "FATAL", "Ver", "Error", "{0} error", "Audio", "Terminal",
        "{0} total", "Commit", "Zoom",
    }),
    "fr": frozenset({
        "{0} commit", "FATAL", "Ver", "Version", "Versions", "Flutter DAP",
        "Exclusions", "Exclusions ({0})", "Collections", "Audio", "Performance",
        "Sources", "Terminal", "Pause", "Dates", "Git", "Session", "{0} types",
        "Commit", "Zoom",
    }),
    "it": frozenset({
        "Dev", "— stdout, stderr, console", "Perf", "file", "Debug",
        "Timestamp", "Display", "Audio", "Volume:",
        "Database (Drift SQL) — {0} exec A / {1} exec B · {2} fp A / {3} fp B",
        "Commit", "Zoom", "File", "Debug {0}",
    }),
    "ja": frozenset({
        "Git",
    }),
    "pt-br": frozenset({
        "local", "FATAL", "Ver", "Volume:", "{0} total", "Git", "Commit", "Zoom",
    }),
}

# Substrings that must survive translation verbatim. Ordered longest-first
# so "Saropa Capture" is matched before "Saropa" during placeholder
# substitution.
BRAND_TOKENS: tuple[str, ...] = (
    # Multi-word brands first (longest-first for placeholder substitution)
    "Saropa Log Capture",
    "Saropa Capture",
    "Saropa Drift Advisor",
    "saropaLogCapture",
    "saropaCapture",
    "GitHub Copilot Chat",
    "VS Code",
    "Visual Studio Code",
    "Grafana Cloud",
    "Firebase Crashlytics",
    "Google Cloud",
    "Open VSX",
    # Single-word brands
    "Saropa",
    "GitHub",
    "Grafana",
    "Firebase",
    "Crashlytics",
    "Google",
    "Loki",
    "Docker",
    "Linux",
    "Copilot",
    "Cursor",
    "Claude",
    "YouTube",
    "Flutter",
    "Dart",
    "Drift",
    "Logcat",
    "Marketplace",
    "Ollama",
    "Mocha",
    # Technical identifiers that look like words but must stay literal.
    ".saropa",
    ".slc",
    ".gitignore",
    ".env",
    "maxLogFiles",
    "google-services.json",
)


def is_brand_only(en_value: str) -> bool:
    """True if the ENTIRE string is brand name(s) and must never be translated.

    Two cases, both identity (the correct translation IS the English text):
      - an explicit full string in BRAND_ONLY_STRINGS;
      - any string that is nothing but brand tokens plus whitespace/punctuation
        once every token is shielded — e.g. "Google", "YouTube", "Crashlytics",
        "Docker", "Firebase Crashlytics", ".env".

    Without the second case, a string that is JUST a brand gets sent to the
    translator and then counted as "untranslated" forever (value == English),
    which both wastes a network call and pollutes the manual-translation gap
    report with names that must stay verbatim.
    """
    if en_value in BRAND_ONLY_STRINGS:
        return True
    shielded, replacements = shield_brands(en_value)
    if not replacements:
        return False  # contains no brand token at all — translate normally
    # Drop the placeholders; if only whitespace/punctuation remains, the whole
    # string was brand(s) and there is nothing left to translate.
    for placeholder, _brand in replacements:
        shielded = shielded.replace(placeholder, "")
    return not any(ch.isalnum() for ch in shielded)


# Format placeholders like {0}, {1}, {count} are substituted at runtime and are
# not translatable text. Drop them before deciding whether a word remains.
_PLACEHOLDER_RE = re.compile(r"\{[^}]*\}")


def is_acronym_only(en_value: str) -> bool:
    """True if the string is a technical acronym (optionally with placeholders).

    Matches both standalone acronyms ("DB", "TODO") and acronym-plus-placeholder
    patterns ("DB {0}", "TODO {count}"). An acronym inside a longer sentence
    (e.g. "Clear SQL baseline") is still translated normally. Callers force
    identity so the label is uniform across all locales.
    """
    if en_value in ACRONYM_ONLY_STRINGS:
        return True
    # Strip {n}/{name} placeholders; if only an acronym + whitespace remains,
    # the translatable content is just the acronym — identity is correct.
    stripped = _PLACEHOLDER_RE.sub("", en_value).strip()
    return stripped in ACRONYM_ONLY_STRINGS


def is_verified_identical(en_value: str, locale: str) -> bool:
    """True if a human verified English is the correct rendering in this locale.

    Per-locale (unlike is_brand_only/is_acronym_only, which hold for every
    locale): the same string may be a verified cognate in one locale and a real
    gap in another. The audit uses this to skip counting a known-good en-copy as
    untranslated, so genuine gaps stay visible while reviewed ones go quiet.
    """
    return en_value in VERIFIED_IDENTICAL.get(locale, frozenset())


def is_no_translatable_content(en_value: str) -> bool:
    """True if the string has no translatable word — only symbols, digits,
    punctuation, and {n} placeholders (e.g. "1 - {0}", "{0} #", "Δ #").

    Like brands/acronyms, identity IS the correct rendering: there is nothing to
    translate, so the value equals English in every locale. Without this skip a
    value==English check counts these as untranslated forever, and the translator
    round-trips them to the engine for identical output on every publish.

    Translatable content = any ASCII letter (a real word or single-letter label
    that could differ per locale, e.g. a column header "A"), OR a run of two or
    more Unicode letters (a non-Latin word). A lone letter-shaped symbol such as
    "Δ" (used here as the math delta, not a word) is NOT translatable — hence the
    2+ run requirement for the non-ASCII case.
    """
    stripped = _PLACEHOLDER_RE.sub("", en_value)
    if any("a" <= ch.lower() <= "z" for ch in stripped):
        return False  # contains ASCII letters — a real word or label
    run = 0
    for ch in stripped:
        if ch.isalpha():
            run += 1
            if run >= 2:
                return False  # a non-Latin word (2+ consecutive letters)
        else:
            run = 0
    return True


def validate_brands(en_value: str, translated: str) -> list[str]:
    """Return list of brand tokens present in English but missing from translation."""
    missing: list[str] = []
    for brand in BRAND_TOKENS:
        if brand in en_value and brand not in translated:
            missing.append(brand)
    return missing


# ---------------------------------------------------------------------------
# Sentinel shielding: swap brand tokens for opaque sentinel tokens before
# sending to the MT engine, then restore them after. This prevents the engine
# from transliterating or "translating" brand names.
#
# Sentinel format: XBQ<L1><L2>VKZ (8 chars, no digits, no adjacent repeats).
# Matches the saropa.com website pipeline. The frame letters (XBQ/VKZ) form
# consonant clusters that never appear in natural text, so the model copies
# them through as opaque tokens rather than trying to translate them.
# ---------------------------------------------------------------------------

_SENT_ALPHABET = "ACDEFGHJLMNPRSTUWY"


_SENT_CAPACITY = len(_SENT_ALPHABET) ** 2  # 324 distinct sentinels


def _sentinel(n: int) -> str:
    """Return the nth sentinel token ``XBQ<L1><L2>VKZ``."""
    if n >= _SENT_CAPACITY:
        raise ValueError(
            f"Sentinel index {n} exceeds capacity {_SENT_CAPACITY} "
            f"— add letters to _SENT_ALPHABET"
        )
    hi, lo = divmod(n, len(_SENT_ALPHABET))
    return "XBQ" + _SENT_ALPHABET[hi] + _SENT_ALPHABET[lo] + "VKZ"


def shield_brands(text: str) -> tuple[str, list[tuple[str, str]]]:
    """Replace brand tokens with sentinel placeholders like XBQACVKZ.

    Returns (shielded_text, [(sentinel, original), ...]).
    Longest brands are replaced first so "Saropa Capture" is one
    token, not "Saropa" + "Log Capture".
    """
    replacements: list[tuple[str, str]] = []
    idx = 0
    for brand in BRAND_TOKENS:
        if brand in text:
            placeholder = _sentinel(idx)
            text = text.replace(brand, placeholder)
            replacements.append((placeholder, brand))
            idx += 1
    return text, replacements


def unshield_brands(
    text: str,
    replacements: list[tuple[str, str]],
) -> str:
    """Restore brand tokens from sentinel placeholders.

    Case-insensitive matching handles models that reCASE the sentinel.
    Per-character duplication tolerance handles models that double letter
    runs (e.g. XBBQQ → XBQ).
    """
    for placeholder, brand in replacements:
        if placeholder in text:
            text = text.replace(placeholder, brand)
            continue
        # Case-insensitive fallback with optional character doubling.
        chars = list(placeholder)
        pattern_str = "".join(f"{re.escape(c)}{{1,2}}" for c in chars)
        pattern = re.compile(pattern_str, re.IGNORECASE)
        text = pattern.sub(brand, text)
    return text
