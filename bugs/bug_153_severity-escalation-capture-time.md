# Bug 153 — Severity escalation signal times logcat lines by capture time

## Status: Open

## Severity: Medium

A replayed logcat history is read as a burst of warnings before an error.

## Problem

```
Severity escalation: 32 warnings preceded the error within 0.5s — lowmemorykiller: process_mrelease 3599 failed: No such process
```

The error is Android failing to release memory of an already closed app (`com.motorola.mobiledesktop`, pid 3599). It does not involve the app under test.

## Reproduction

1. Start a capture while logcat holds history.
2. Read the severity-escalation signals.

Log: `d:\src\contacts\reports\20261218\20261218_120836_contacts.log`, file lines 1634 and 1636.

**Frequency:** Seen twice in one session.

## Root Cause

- The window uses the capture time (`[12:08:45.x]`), not the logcat time on the line. History spread over two hours arrives in under one second.
- 32 is the window's size cap (`src/ui/viewer/viewer-root-cause-hints-embed-collect-bursts.ts:188`), so the real count is unknown.
- Lines from every process count (see bug 151).

## Proposed Fix

- For logcat lines, time the window by the logcat timestamp.
- Count only the app under test's process ids.
- Show "32+" when the cap is reached.

## Changes Made
