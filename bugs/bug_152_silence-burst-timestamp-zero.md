# Bug 152 — Silence-then-burst signal reports an epoch-sized silence

## Status: Open

## Severity: High

A high-confidence "possible UI freeze" is raised from a line with no timestamp.

## Problem

```
Log silence (1797614155.9s) followed by burst of 23 lines in 829ms — possible UI freeze or watchdog event
Log silence (1797613725.3s) followed by burst of 916 lines in 381ms — possible UI freeze or watchdog event
```

1,797,614,155.9 s is about 57 years: the burst's clock time counted from 1970.

## Reproduction

1. Open a log that mixes timestamped lines with blank or marker lines.
2. Read the silence-burst signals.

Log: `d:\src\contacts\reports\20261218\20261218_120836_contacts.log`. The 23-line burst is file lines 1867 to 1889 (12:15:55.936 to 12:15:56.765).

**Frequency:** Seen twice in one session.

## Root Cause

- `src/ui/viewer/viewer-file-loader.ts` (lines 229 to 258) gives lines without a time `timestamp: 0`.
- `src/ui/viewer/viewer-root-cause-hints-embed-collect-bursts.ts:113` accepts 0 as a real time (`isFinite(0)`).
- Line 132 computes `ts - 0`, which always exceeds the minimum silence.

Also: the report excerpt shows line 1846, 21 lines before the burst (see bug 151, line-number base). The session produced two signal reports with the same title and evidence for the 23-line burst.

## Proposed Fix

- At line 113 require `row.timestamp > 0`.
- Skip untimed rows without resetting `prevTs`, so a blank line does not hide a real gap (today line 167 sets it to null).
- Add a test: a blank line between two timed lines raises no burst.

## Changes Made
