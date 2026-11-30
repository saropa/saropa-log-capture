# -*- coding: utf-8 -*-
"""Tests for version.py — saropa.com backlink handling and changelog stamping."""

import os
import sys
import tempfile
import unittest
from unittest import mock

# `modules` lives in the `scripts/` directory, which is two levels above this
# file (scripts/modules/publish/). Going up three would land on the repo root,
# where `modules` is not importable.
_SCRIPTS_DIR = os.path.normpath(
    os.path.join(os.path.dirname(__file__), os.pardir, os.pardir)
)
sys.path.insert(0, _SCRIPTS_DIR)

from modules.publish import version as version_mod  # noqa: E402
from modules.publish.version import (  # noqa: E402
    _check_and_fix_intro,
    _find_intro_line,
    _log_link_for,
    _stamp_changelog,
)

# saropa.com changelog base — the [log] link target since the GitHub blob
# links were retired.
_SITE = "https://saropa.com/developers/saropa-log-capture/changelog/#"

# Legacy GitHub blob URL — used only to build test inputs that exercise the
# migration path from old-format changelog entries.
_LEGACY_REPO = "https://github.com/saropa/saropa-log-capture/blob"


def _log(anchor: str) -> str:
    """Full markdown [log] link for a saropa.com anchor like 'v9-9-0'."""
    return f"[log]({_SITE}{anchor})"


def _legacy_log(ref: str) -> str:
    """Legacy GitHub blob [log] link (tag like 'v9.9.0' or 'main')."""
    return f"[log]({_LEGACY_REPO}/{ref}/CHANGELOG.md)"


def _site(anchor: str) -> str:
    """Legacy separate [saropa.com] link (now redundant with [log])."""
    return f"[saropa.com]({_SITE}{anchor})"


class _ChangelogTestCase(unittest.TestCase):
    """Base class: gives each test its own temp CHANGELOG.md, patched in."""

    def setUp(self) -> None:
        # A fresh file per test keeps tests independent (no shared state).
        fd, self.path = tempfile.mkstemp(suffix=".md")
        os.close(fd)
        # Redirect the module's path lookup so the real CHANGELOG is never touched.
        patcher = mock.patch.object(
            version_mod, "_resolve_changelog_path", return_value=self.path
        )
        patcher.start()
        self.addCleanup(patcher.stop)

    def tearDown(self) -> None:
        if os.path.exists(self.path):
            os.remove(self.path)

    def write(self, text: str) -> None:
        """Write CHANGELOG content (newline='' so line endings stay as given)."""
        with open(self.path, "w", encoding="utf-8", newline="") as f:
            f.write(text)

    def read(self) -> str:
        """Read CHANGELOG content back without newline translation."""
        with open(self.path, encoding="utf-8", newline="") as f:
            return f.read()


class LogLinkForTests(unittest.TestCase):
    """_log_link_for builds the saropa.com changelog anchor link."""

    def test_normal_version(self) -> None:
        """9.8.3 yields the #v9-8-3 anchor link on saropa.com."""
        self.assertEqual(_log_link_for("9.8.3"), _log("v9-8-3")[1:])

    def test_version_with_zeros(self) -> None:
        """Zero components are kept literally: 1.0.0 -> #v1-0-0."""
        self.assertEqual(_log_link_for("1.0.0"), _log("v1-0-0")[1:])

    def test_dots_become_hyphens(self) -> None:
        """The anchor has no dots and starts with 'v'."""
        anchor = _log_link_for("12.34.56").rsplit("#", 1)[1].rstrip(")")
        self.assertEqual(anchor, "v12-34-56")
        self.assertNotIn(".", anchor)


class FindIntroLineTests(unittest.TestCase):
    """_find_intro_line locates the summary line under a version heading."""

    def test_finds_intro_under_heading(self) -> None:
        """Returns the index of the first non-blank line after the heading."""
        lines = ["# Changelog\n", "\n", "## [9.9.0]\n", "\n", "Summary.\n", "\n", "### Fixed\n"]
        self.assertEqual(_find_intro_line(lines, "9.9.0"), 4)

    def test_none_when_heading_followed_by_subheading(self) -> None:
        """A '###' straight after the heading means no intro."""
        lines = ["## [9.9.0]\n", "\n", "### Fixed\n", "- x\n"]
        self.assertIsNone(_find_intro_line(lines, "9.9.0"))

    def test_none_when_heading_followed_by_rule(self) -> None:
        """A '---' straight after the heading means no intro."""
        lines = ["## [9.9.0]\n", "---\n", "text\n"]
        self.assertIsNone(_find_intro_line(lines, "9.9.0"))

    def test_none_when_version_missing(self) -> None:
        """A different version's heading must not match."""
        lines = ["## [9.8.0]\n", "\n", "Other summary.\n"]
        self.assertIsNone(_find_intro_line(lines, "9.9.0"))


class CheckAndFixIntroTests(_ChangelogTestCase):
    """_check_and_fix_intro validates and repairs the [log] backlink."""

    def _doc(self, intro: str) -> str:
        """Changelog whose 9.9.0 section opens with `intro`."""
        return f"# Changelog\n\n## [9.9.0]\n\n{intro}\n\n### Fixed\n\n- thing\n"

    def test_correct_link_leaves_file_unchanged(self) -> None:
        """Correct saropa.com [log] link: 'ok' and no rewrite."""
        doc = self._doc(f"Summary. {_log('v9-9-0')}")
        self.write(doc)
        self.assertEqual(_check_and_fix_intro("9.9.0"), "ok")
        self.assertEqual(self.read(), doc)

    def test_legacy_github_link_migrated(self) -> None:
        """A legacy GitHub blob [log] link is rewritten to saropa.com."""
        self.write(self._doc(f"Summary. {_legacy_log('v9.9.0')}"))
        self.assertEqual(_check_and_fix_intro("9.9.0"), "ok")
        content = self.read()
        self.assertIn(_log("v9-9-0"), content)
        self.assertNotIn("github.com", content)

    def test_legacy_github_main_ref_migrated(self) -> None:
        """A [log] link pointing at GitHub `main` is migrated to saropa.com."""
        self.write(self._doc(f"Summary. {_legacy_log('main')}"))
        self.assertEqual(_check_and_fix_intro("9.9.0"), "ok")
        content = self.read()
        self.assertIn(_log("v9-9-0"), content)
        self.assertNotIn("/blob/main/", content)

    def test_redundant_saropa_link_stripped(self) -> None:
        """The old-format separate [saropa.com] link is removed."""
        self.write(self._doc(
            f"Summary. {_legacy_log('v9.9.0')} · {_site('v9-9-0')}"
        ))
        self.assertEqual(_check_and_fix_intro("9.9.0"), "ok")
        content = self.read()
        # The [log] link now points to saropa.com.
        self.assertIn(_log("v9-9-0"), content)
        # The separate [saropa.com] link should be gone.
        self.assertNotIn("[saropa.com]", content)

    def test_wrong_anchor_is_fixed(self) -> None:
        """A stale version anchor on the [log] link is corrected."""
        self.write(self._doc(f"Summary. {_log('v9-8-3')}"))
        self.assertEqual(_check_and_fix_intro("9.9.0"), "ok")
        content = self.read()
        self.assertIn(_log("v9-9-0"), content)
        self.assertNotIn("v9-8-3", content)

    def test_no_intro_returns_missing(self) -> None:
        """Heading followed directly by '###' has no intro."""
        self.write("## [9.9.0]\n\n### Fixed\n\n- thing\n")
        self.assertEqual(_check_and_fix_intro("9.9.0"), "missing")

    def test_intro_without_log_link_returns_missing(self) -> None:
        """An intro with no log link is incomplete."""
        self.write(self._doc("Summary only."))
        self.assertEqual(_check_and_fix_intro("9.9.0"), "missing")


class StampChangelogTests(_ChangelogTestCase):
    """_stamp_changelog turns an unreleased heading into a versioned one."""

    def test_replaces_unreleased(self) -> None:
        """'## [Unreleased]' becomes '## [9.9.0]'."""
        self.write("# Changelog\n\n## [Unreleased]\n\nText.\n")
        self.assertTrue(_stamp_changelog("9.9.0"))
        content = self.read()
        self.assertIn("## [9.9.0]", content)
        self.assertNotIn("Unreleased", content)

    def test_replaces_versioned_unreleased(self) -> None:
        """'## [9.9.0] - Unreleased' becomes '## [9.9.0]'."""
        self.write("# Changelog\n\n## [9.9.0] - Unreleased\n\nText.\n")
        self.assertTrue(_stamp_changelog("9.9.0"))
        content = self.read()
        # The module writes in text mode, so Windows turns "\n" into "\r\n";
        # compare per-line instead of matching a raw newline.
        self.assertIn("## [9.9.0]", content.splitlines())
        self.assertNotIn("Unreleased", content)


if __name__ == "__main__":
    unittest.main()
