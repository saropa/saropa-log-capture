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
    _saropa_link_for,
    _stamp_changelog,
)

_REPO = "https://github.com/saropa/saropa-log-capture/blob"
_SITE = "https://saropa.com/developers/saropa-log-capture/changelog/#"


def _log(ref: str) -> str:
    """Full markdown log link for a blob ref (tag like 'v9.9.0' or 'main')."""
    return f"[log]({_REPO}/{ref}/CHANGELOG.md)"


def _site(anchor: str) -> str:
    """Full markdown saropa.com link for an anchor like 'v9-9-0'."""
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


class SaropaLinkForTests(unittest.TestCase):
    """_saropa_link_for builds the saropa.com anchor link."""

    def test_normal_version(self) -> None:
        """9.8.3 yields the #v9-8-3 anchor link."""
        self.assertEqual(_saropa_link_for("9.8.3"), _site("v9-8-3")[1:])

    def test_version_with_zeros(self) -> None:
        """Zero components are kept literally: 1.0.0 -> #v1-0-0."""
        self.assertEqual(_saropa_link_for("1.0.0"), _site("v1-0-0")[1:])

    def test_dots_become_hyphens(self) -> None:
        """The anchor has no dots and starts with 'v'."""
        anchor = _saropa_link_for("12.34.56").rsplit("#", 1)[1].rstrip(")")
        self.assertEqual(anchor, "v12-34-56")
        self.assertNotIn(".", anchor)


class LogLinkForTests(unittest.TestCase):
    """_log_link_for builds the GitHub CHANGELOG blob link."""

    def test_normal_version(self) -> None:
        """9.8.3 yields a link pinned to the v9.8.3 tag."""
        self.assertEqual(_log_link_for("9.8.3"), _log("v9.8.3")[1:])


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
    """_check_and_fix_intro validates and repairs both backlinks."""

    def _doc(self, intro: str) -> str:
        """Changelog whose 9.9.0 section opens with `intro`."""
        return f"# Changelog\n\n## [9.9.0]\n\n{intro}\n\n### Fixed\n\n- thing\n"

    def test_both_links_correct_leaves_file_unchanged(self) -> None:
        """Correct log + saropa.com links: 'ok' and no rewrite."""
        doc = self._doc(f"Summary. {_log('v9.9.0')} · {_site('v9-9-0')}")
        self.write(doc)
        self.assertEqual(_check_and_fix_intro("9.9.0"), "ok")
        self.assertEqual(self.read(), doc)

    def test_missing_saropa_link_is_added(self) -> None:
        """Absent saropa.com link is inserted right after the log link."""
        self.write(self._doc(f"Summary. {_log('v9.9.0')}"))
        self.assertEqual(_check_and_fix_intro("9.9.0"), "ok")
        self.assertIn(
            f"Summary. {_log('v9.9.0')} · {_site('v9-9-0')}", self.read()
        )

    def test_wrong_saropa_anchor_is_fixed(self) -> None:
        """A stale anchor is replaced, not duplicated."""
        self.write(self._doc(f"Summary. {_log('v9.9.0')} · {_site('v9-8-3')}"))
        self.assertEqual(_check_and_fix_intro("9.9.0"), "ok")
        content = self.read()
        self.assertIn(_site("v9-9-0"), content)
        self.assertNotIn("v9-8-3", content)
        self.assertEqual(content.count("saropa.com]("), 1)

    def test_main_ref_rewritten_to_version(self) -> None:
        """A log link at `main` is repointed to the tag, and saropa.com added."""
        self.write(self._doc(f"Summary. {_log('main')}"))
        self.assertEqual(_check_and_fix_intro("9.9.0"), "ok")
        content = self.read()
        self.assertIn(_log("v9.9.0"), content)
        self.assertNotIn("/blob/main/", content)
        self.assertIn(_site("v9-9-0"), content)

    def test_no_intro_returns_missing(self) -> None:
        """Heading followed directly by '###' has no intro."""
        self.write("## [9.9.0]\n\n### Fixed\n\n- thing\n")
        self.assertEqual(_check_and_fix_intro("9.9.0"), "missing")

    def test_intro_without_log_link_returns_missing(self) -> None:
        """An intro with no log link is incomplete, even with a saropa.com link."""
        self.write(self._doc(f"Summary only. {_site('v9-9-0')}"))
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
