# Bug 151 — ANR risk signal counts other apps' logcat lines

## Status: Open

## Severity: Medium

Every session with device-wide logcat can report an ANR risk that the app under test did not cause. The reader chases a freeze that does not exist.

## Problem

```
Signal: ANR risk: medium (score 36) — 2 Choreographer warnings, 2 Dropped frames, 2 Jank indicators
```

The session log contains no line from the app under test (`com.saropamobile.app`). The two matching lines belong to other apps:

```
11:57:51.812 12998 12998 I Choreographer: Skipped 73 frames!   (pid 12998 = com.peacocktv.peacockandroid)
11:57:52.477 13022 13022 I Choreographer: Skipped 122 frames!  (pid 13022 = au.com.shiftyjelly.pocketcasts)
```

Log: `d:\src\contacts\reports\20261218\20261218_120836_contacts.log`, 1,977 lines.

## Reproduction

1. Start a capture while logcat holds device history from other apps.
2. Open the ANR risk signal report.

**Frequency:** Seen once.

## Root Cause

1. `src/modules/analysis/anr-risk-scorer.ts` `scanAnrRisk` matches every line of the body. It does not filter by process id or package.
2. The same 2 lines match three patterns (`choreographer`, `skipped N frames`, `doing too much work`). Score = 2×5 + 2×3 + 2×10 = 36. One event counted once would score at most 20 (low).

Two further defects in the same report, cause not yet traced:

- The "All errors in session" line numbers are 21 lower than the file line numbers used by the evidence excerpts. The list says line 407 and 1615; the messages are at file lines 428 and 1636. The excerpts then show unrelated lines.
- Logcat history from before the session start (09:57 to 11:58, session started 12:08) is counted as part of the session.

## Proposed Fix

- Score only lines whose logcat pid belongs to the app under test. Score nothing when the app never appears.
- Count each line once, at its highest matching weight.
- Use one line-number base for the error list and the excerpts.

## Changes Made
