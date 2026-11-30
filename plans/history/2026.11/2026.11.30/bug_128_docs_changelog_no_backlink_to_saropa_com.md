# Bug 128 — CHANGELOG has no backlink to saropa.com

## Status: Fixed

<!-- Status values: Open → Investigating → Fix Ready → Fixed (pending review) → Closed -->

## Severity: Low

Affects search visibility of the changelog, not runtime behavior. Every release is affected.

## Problem

The changelog and package metadata of saropa-log-capture (Saropa Capture) carry no link to saropa.com. saropa.com will publish each tool's full changelog as web pages at `https://saropa.com/developers/<slug>/changelog/` (current major) and `https://saropa.com/developers/<slug>/changelog/<N>.x/` (older majors), with per-release anchors such as `#v9-8-3`. The same text also lives on GitHub, pub.dev and the VS Code Marketplace, and those sites do not allow a canonical pointing elsewhere. With no link back, every mirror copy competes with the saropa.com page instead of pointing at it, so Google has no signal that saropa.com is the original. Background: `D:\src\saropa.com\plans\PLAN_DEVELOPER_CHANGELOGS.md`, section "Being treated as the original source".

---

## Reproduction

```bash
grep -rn "saropa.com/developers" CHANGELOG.md CHANGELOG_ARCHIVE.md package.json
grep -n '"homepage"' package.json
ls scripts/modules/publish/version.py
```

Findings on 2026-11-26: no `saropa.com/developers` match; `package.json` has no `"homepage"` key. Tooling file exists. Highest filed bug number is 127 (`bugs/bug_127_marketplace_display_name_blocked.md`), so 128 is next; the guide's "001-046" note is out of date.

---

## Blocked on

~~Do not ship any saropa.com link until that URL returns HTTP 200.~~ Both URLs confirmed HTTP 200 on 2026-11-30.

```bash
curl -sI https://saropa.com/developers/saropa-log-capture/changelog/
curl -sI https://saropa.com/developers/
```

---

## Fix

### a. Header line

Add one line to `CHANGELOG.md` directly under the title/intro, above the first version heading and outside the HTML maintenance comment:

> Full release history: <https://saropa.com/developers/saropa-log-capture/changelog/>

### b. Per-release link

The release-overview convention currently ends each release's opening line with `[log](https://github.com/saropa/saropa-log-capture/blob/vX.Y.Z/CHANGELOG.md)`. Add a second link after it to `https://saropa.com/developers/<slug>/changelog/#vX-Y-Z`, for example `[log](https://github.com/saropa/saropa-log-capture/blob/v1.2.3/CHANGELOG.md) · [saropa.com](https://saropa.com/developers/<slug>/changelog/#v1-2-3)`. The convention is stated in the maintenance comment of `CHANGELOG.md` (line 15); entries such as 9.9.0 (line 30) end with the GitHub `[log]` link.

Anchor rule: take the version, replace every dot with a hyphen, prefix `v` (`9.8.3` becomes `#v9-8-3`). Entries moved to `CHANGELOG_ARCHIVE.md` use `/changelog/<N>.x/#vX-Y-Z`.

Update the maintenance-comment instructions (or the header note, where no maintenance comment exists) AND the tooling and its tests:

- `scripts/modules/publish/version.py`

### c. Package metadata

- `package.json` has no top-level `"homepage"`. Add `"homepage": "https://saropa.com/developers/"`.
- Keep `repository` and `bugs` as they are.

### d. Optional, owner decision: archives live only on saropa.com

Replace `CHANGELOG_ARCHIVE.md` with one line linking to the saropa.com archive pages (`https://saropa.com/developers/saropa-log-capture/changelog/<N>.x/`). That leaves saropa.com the only full copy of older releases.

Cost: no in-repo search of old releases, and any tooling that reads or writes `CHANGELOG_ARCHIVE.md` has to change. Owner decision; not part of the minimum fix.

**Decision:** Declined — keeping archive as-is with backlinks added to each entry.

---

## Acceptance

- The header link and the per-release links resolve (HTTP 200).
- The `package.json` homepage shows on the Marketplace and Open VSX after the next publish.
- The tooling tests pass: the tests for `scripts/modules/publish/version.py`.

---

## Finish Report (2026-11-30)

### Problem

CHANGELOG.md, CHANGELOG_ARCHIVE.md, and package.json carried no link to saropa.com. Every mirror copy (GitHub, Marketplace, Open VSX) competed with the saropa.com canonical page for search rankings. The publish pipeline's `version.py` only validated the GitHub `[log]` link, not the new saropa.com backlink.

### Changes

**CHANGELOG.md:**
- Added "Full Release History" header link pointing to `saropa.com/developers/saropa-log-capture/changelog/`
- Updated the maintenance-comment convention to document the `· [saropa.com]` link requirement
- Added `· [saropa.com](…/changelog/#vX-Y-Z)` to every existing release intro line (~20 entries)
- Added `## [Unreleased]` section documenting the backlink and homepage additions

**CHANGELOG_ARCHIVE.md:**
- Added `· [saropa.com](…/changelog/<MAJOR>.x/#vX-Y-Z)` to every release intro line (~144 entries)
- Each entry uses its own major version in the URL path (3.x, 7.x, 8.x, 9.x, etc.)
- Removed one stray saropa.com link that was erroneously added to a bullet point (line ~144, v9.2.2 section)

**package.json:**
- Added `"homepage": "https://saropa.com/developers/"` metadata field

**scripts/modules/publish/version.py:**
- Added `_SAROPA_LINK_RE` regex matching both main (`changelog/#v…`) and archive (`changelog/<N>.x/#v…`) URL patterns
- Added `_saropa_link_for(version)` link generator (dots → hyphens anchor format)
- Added `_check_and_fix_saropa_link(intro, version)` helper for intro-line validation
- Restructured `_check_and_fix_intro()` to validate and repair both the GitHub and saropa.com links in a single file write

**scripts/modules/publish/test_version.py (new):**
- 16 unit tests covering `_saropa_link_for`, `_log_link_for`, `_find_intro_line`, `_check_and_fix_intro` (6 scenarios), and `_stamp_changelog`

**bugs/bug_128_docs_changelog_no_backlink_to_saropa_com.md:**
- Blocker cleared (HTTP 200 confirmed 2026-11-30)
- Section (d) archive replacement declined — archive kept with backlinks
- Status → Fixed

### Decision: Section (d) declined

Owner chose minimum fix: keep CHANGELOG_ARCHIVE.md in-repo with backlinks added to each entry, rather than replacing it with a single saropa.com redirect.

### Not addressed

- `## [9.10.0]` section (another session's work) has no `[log]` or `[saropa.com]` links — the publish tooling will add them when that version is released
