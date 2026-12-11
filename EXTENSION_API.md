# Saropa Capture: Integration Guide and Extension API

This guide is for developers of other apps and VS Code extensions who want their logs captured by **Saropa Capture** (Marketplace id `saropa.saropa-log-capture`), with useful metadata and clickable source links. It covers every capture route, the full public API, metadata contributions, and the exact line formats the viewer recognizes.

All behavior described here is the behavior of API version `3`. Members added in version 3 are marked **(v3)**; guard them with `api.apiVersion >= 3` ([4.1](#41-getting-the-api)). Where something is not supported, this guide says so.

---

## Contents

1. [How capture works (read this first)](#1-how-capture-works-read-this-first)
2. [Capture routes and which to pick](#2-capture-routes-and-which-to-pick)
3. [Settings and filters that can drop output](#3-settings-and-filters-that-can-drop-output)
4. [The public extension API](#4-the-public-extension-api)
5. [Metadata: headers, session metadata, sidecar files](#5-metadata-headers-session-metadata-sidecar-files)
6. [Formatting log lines](#6-formatting-log-lines)
7. [Apps outside VS Code (CLI, server, mobile)](#7-apps-outside-vs-code-cli-server-mobile)
8. [Complete example extension](#8-complete-example-extension)
9. [Troubleshooting checklist](#9-troubleshooting-checklist)
10. [Limitations](#10-limitations)

---

## 1. How capture works (read this first)

- A **capture session** is one recording into one log file. It starts in one of two ways:
  - **A VS Code debug session starts.** Saropa Capture registers a Debug Adapter Protocol (DAP) tracker for every debug type (`*`).
  - **(v3) An extension calls `writeLine()`, `writeLines()`, or `insertMarker()` while nothing is being captured.** A **standalone session** is opened; no debug session is needed (see [Standalone sessions](#standalone-sessions-v3)).
- Each capture session writes a plain-text log file:
  `<workspace>/<logDirectory>/<YYYYMMDD>/<YYYYMMDD>_<HHMMSS>_<project>.log`
  `logDirectory` defaults to `reports`. `<project>` is the workspace folder name with every character outside `[a-zA-Z0-9_-]` replaced by `_`. When a part reaches `saropaCapture.maxLines` (default 100,000) lines, capture continues in `<base>_002.log`, `<base>_003.log`, and so on.
- Every file starts with a context header (`=== SAROPA LOG CAPTURE — SESSION START ===` ... `==========================================`) containing the extension version, date, project, debug adapter type, launch configuration name and properties (including environment variables, which are written **in plain text** unless the user adds name patterns to `saropaCapture.redactEnvVars`; that list is empty by default), VS Code version, OS, and development environment details. Integration providers can add lines to this header (see [section 5](#5-metadata-headers-session-metadata-sidecar-files)).
- Each captured line is written as:

  ```text
  [HH:MM:SS.mmm] [category] text
  ```

  The timestamp is present when `saropaCapture.includeTimestamp` is on (default). `[+125ms]` elapsed time follows it when `saropaCapture.includeElapsedTime` is on (default off). `[file.ext:line:col]` follows the category when `saropaCapture.includeSourceLocation` is on (default off) and the line carries a source location (from a DAP output event, or from the `sourcePath` option of `writeLine()`).
- Severity (error, warning, and so on), clickable file links, and tags are **not stored** in the file. The viewer derives them from the line text each time it renders. This is why line formatting ([section 6](#6-formatting-log-lines)) matters.
- All settings live under the `saropaCapture.` namespace.

### Standalone sessions (v3)

A standalone session is an ordinary capture session with no debugger behind it: same log folder, context header, viewer, session list, splitting, retention, and integration providers.

- Debug adapter type `saropa-api`, configuration name `Saropa Capture API`. It belongs to the first workspace folder.
- It needs an open workspace folder and `saropaCapture.enabled` set to `true`.
- Opening is asynchronous. Writes made meanwhile are queued in order and report `'queued'`.
- Only one is open at a time. It stays open until one of these happens:
  - the user runs **Saropa Capture: Stop Capture** while the focused debug session is not being captured (a Stop pressed while the session is still opening closes it once it has opened; the writes already queued are kept);
  - a debug capture starts (the standalone session is finalized and later writes go to the debug session, including a debug capture that finishes starting while the standalone session is still opening);
  - the user turns `saropaCapture.enabled` off;
  - the extension deactivates (window close or reload).
- Every one of these finalizes the log the same way a debug session's end does: integration providers' `onSessionEnd` runs and their metadata and sidecar files are saved. This also applies to debug captures when capture is turned off or the extension deactivates. On deactivate, Saropa Capture waits up to 4 seconds for finalization so a slow provider cannot hold up shutdown.
- If capture is turned off while the session is still opening, the queued writes are dropped and logged to the **Saropa Capture** output channel.
- A standalone session and a debug session started in the same second get separate log files (the later one gets a `-2` suffix after the project name).

---

## 2. Capture routes and which to pick

| Route | Lands in main log | Needs a debug session | Best for |
| --- | --- | --- | --- |
| A. Debug adapter output (DAP `output` events) | Yes | Yes | Any program launched with F5 / `launch.json` |
| B. Extension API `writeLine()` / `writeLines()` | Yes | No (v3) | VS Code extensions emitting their own diagnostics |
| C. Integration provider (API) | Header lines, streamed lines, metadata, sidecar files | No; runs for every capture session | Attaching context, snapshots, or artifacts to each session |
| D. External log file tailing | No, sidecar file `<base>.<label>.log` | No; needs a capture session | Servers or tools that write their own log files |
| E. Terminal capture | No, sidecar file `<base>.terminal.log` | No; needs a capture session | Output printed to the Integrated Terminal |
| F. Android `adb logcat` stream | Yes (category `logcat`) | Dart debug session, or any capture session when `adbLogcat` is listed in the adapters | Android / Flutter apps on a device or emulator |
| G. Open Tailed File command | No capture session; live view only | No | Watching any workspace `.log` file in the viewer |

### A. Debug adapter output (DAP)

Anything a debug adapter sends as a DAP `output` event is captured: `stdout`, `stderr`, `console`, and custom categories. The DAP `category` becomes the `[category]` in the file (missing category is recorded as `console`). Trailing newlines are trimmed, and an event that is empty after trimming is skipped. One output event is one log entry: embedded newlines inside a single event (such as a stack trace) are written as one block and are not split.

If the event carries `source.path`, `line`, and `column`, those are exposed to API listeners as `sourcePath` / `sourceLine` and written as `[basename:line:col]` when `saropaCapture.includeSourceLocation` is on.

Pick this when the program already runs under the VS Code debugger. Nothing extra is required.

Output that a debug configuration sends to the Integrated Terminal or an external console (for example `"console": "integratedTerminal"` or `"externalTerminal"` in many adapters) is not delivered to VS Code as DAP `output` events, so it does not reach the main log. Use the debug adapter's internal console option if one exists, or route E / D.

Up to 500 output events that arrive before the capture session finishes starting are buffered and replayed.

### B. Extension API `writeLine()`

A VS Code extension can write lines straight into a capture session, with or without a debugger running. See [section 4](#4-the-public-extension-api). Lines pass through exclusions, flood protection, and spam suppression, but **not** the category whitelist (an explicit API write is always accepted by category). Multi-line text is split on `\n` into separate log lines. The return value says what happened to the line (v3).

### C. Integration provider

Register a provider through the API to contribute header lines at session start, stream lines during the session, store metadata with the session, and write sidecar files next to the log at session end. See [section 5](#5-metadata-headers-session-metadata-sidecar-files).

### D. External log file tailing

During a capture session, Saropa Capture can tail log files written by other processes.

1. Add paths to `saropaCapture.integrations.externalLogs.paths` (workspace-relative or absolute; glob paths such as `logs/*.log` tail the most recently modified match).
2. Add `externalLogs` to `saropaCapture.integrations.adapters` (it is not in the default list).

New lines are buffered in memory (capped by `saropaCapture.integrations.externalLogs.maxLinesPerFile`, default 10,000; oldest dropped first) and written at session end as `<base>.<label>.log` next to the main log, where `<label>` is derived from the file name (`logs/app.log` becomes `app`). Related settings: `createIfMissing` (default off), `followRotation` (default off), `prefixLines` (default on), `writeSidecars` (default on). External log lines do **not** appear in the main log file or live viewer stream. The command **Saropa Capture: Open external logs for this session** opens them.

Optional: `saropaCapture.integrations.unifiedLog.writeAtSessionEnd` (default off) writes `<base>.unified.jsonl`, one JSON object `{ "source", "text" }` per line, merging the main log, the terminal sidecar, and external sidecars.

### E. Terminal capture

`terminal` is in the default `saropaCapture.integrations.adapters` list. Terminal output is captured only when VS Code exposes the proposed `onDidWriteTerminalData` API to the extension; when it does not, terminal capture is silently skipped. Captured lines are buffered (`saropaCapture.integrations.terminal.maxLines`, default 50,000) and written at session end as `<base>.terminal.log`. `saropaCapture.integrations.terminal.whichTerminals` chooses `active` (default), `all`, or `linked` terminals. Terminal output does not appear in the main log.

### F. Android `adb logcat`

When the debug adapter type is `dart` and `saropaCapture.integrations.adbLogcat.enabled` is on (default), or when `adbLogcat` is listed in `saropaCapture.integrations.adapters`, `adb logcat` is spawned and its lines stream into the main log with category `logcat`. Filters: `minLevel`, `tagFilters`, `filterByPid` (default on, using the process id from the DAP `process` event), `captureDeviceOther` (default off). Requires `adb` on `PATH`.

### G. Open Tailed File (no debug session)

The command **Saropa Capture: Open Tailed File** lists workspace files matching `saropaCapture.tailPatterns` (default `**/*.log`, excluding `node_modules`) and opens the chosen one in the log viewer, following new lines as they are appended. This gives the viewer's severity colors, links, and filters for any log file, but it does not create a capture session, a new log file, or metadata.

---

## 3. Settings and filters that can drop output

Check each of these when a line is missing.

| Setting / mechanism | Default | Effect |
| --- | --- | --- |
| `saropaCapture.enabled` | `true` | When `false`, DAP output is ignored, no session is opened, and `writeLine()` returns `'disabled'`. Turning it off stops every running capture. |
| `saropaCapture.captureAll` | `true` | When `false`, DAP output is captured only if its category is in `saropaCapture.categories`. Does not apply to `writeLine()`. |
| `saropaCapture.categories` | `["console","stderr","stdout"]` | The whitelist used when `captureAll` is `false`. A dropped category is reported once per session in the **Saropa Capture** output channel. |
| `saropaCapture.exclusions` | `[]` | Plain strings match case-insensitively; `/regex/` entries are regular expressions. Matching lines are **not written to the file** (applies to DAP output and `writeLine()`, which returns `'excluded'`). The first match per pattern is reported in the output channel for DAP output. |
| Flood protection | always on | More than 100 consecutive **identical** lines within one second are suppressed; one line per second gets through, preceded by a `[FLOOD SUPPRESSED: N identical messages]` summary with category `system`. Lines that differ (for example by a counter or timestamp) are never flood-suppressed. `writeLine()` returns `'floodSuppressed'`. |
| Spam suppression | always on | Consecutive lines matching a spam pattern are collapsed into one `[SPAM SUPPRESSED: N <name> lines (<time range>)]` summary. Built-in pattern: Android `BLASTBufferQueue` + `acquireNextBufferLocked`. Add your own with `saropaCapture.spamPatterns` (each entry is a comma-separated list of substrings that must all appear). `writeLine()` returns `'spamSuppressed'`. |
| Pause | n/a | While capture is paused (**Saropa Capture: Pause/Resume Capture**), lines are neither written nor shown; `writeLine()` returns `'paused'`. |
| `saropaCapture.maxLines` | `100000` | Not a drop: the log continues in a new part file. |
| `saropaCapture.splitRules` | all `0` (off) | Not a drop: splits by keyword, duration, size, line count, or silence. |
| `saropaCapture.maxLogFiles` | `0` (unlimited) | Older sessions beyond this count are moved to the trash. |
| Viewer backlog | 20,000 lines | If the viewer falls behind, the oldest not-yet-displayed live lines are dropped **from the live view only** and a notice is shown. The file keeps every line. |
| `saropaCapture.diagnosticCapture` | `false` | When on, every DAP output event is traced in the output channel with its fate: `captured`, `dropped (category not in capture list)`, `dropped (exclusion "...")`, `flood-suppressed`, `spam-suppressed`, or `dropped (capture paused)`. A Debug Console line that never appears in this trace was never delivered over DAP. API lines are traced with their outcome as well. |
| `saropaCapture.verboseDap` | `false` | Writes all raw DAP protocol messages to the log (very high volume). |

Viewer-only settings that change how lines are **classified** but never drop them: `saropaCapture.levelDetection`, `saropaCapture.stderrTreatAsError`, `saropaCapture.severityKeywords` (see [section 6.2](#62-severity-detection)).

---

## 4. The public extension API

### 4.1 Getting the API

```typescript
import * as vscode from 'vscode';

const SAROPA_ID = 'saropa.saropa-log-capture';

async function getSaropaApi(): Promise<SaropaLogCaptureApi | undefined> {
    const ext = vscode.extensions.getExtension<SaropaLogCaptureApi>(SAROPA_ID);
    if (!ext) { return undefined; } // not installed
    const api = ext.isActive ? ext.exports : await ext.activate();
    if (!api || typeof api.apiVersion !== 'number') { return undefined; }
    return api; // check api.apiVersion >= 3 before using v3 members
}
```

- **Extension id:** `saropa.saropa-log-capture` (publisher `saropa`, name `saropa-log-capture`).
- **Activation:** the extension declares `onDebugAdapterProtocolTracker` and also activates on its own views and commands. Calling `ext.activate()` from your extension activates it on demand; `activate()` returns the API object synchronously once loaded.
- **Hard vs optional dependency:**
  - Hard: add `"extensionDependencies": ["saropa.saropa-log-capture"]` to your `package.json`. VS Code then requires it to be installed and activates it before your extension.
  - Optional (recommended for most integrations): do not declare it; call `getExtension()` and treat `undefined` as "not installed".
- **Extension host:** Saropa Capture declares `"extensionKind": ["workspace"]`. In remote setups (SSH, WSL, Dev Containers, Codespaces) it runs in the remote extension host. VS Code only exposes `exports` to extensions in the same extension host, so a UI-kind extension cannot reach the API in a remote window.
- **Version check:** `api.apiVersion` is `3`. Version 3 only adds to version 2, so code written for v2 keeps working. An installed copy may be older than the types you compile against, so guard newer members:
  - `apiVersion >= 2`: `getSignalDelta()` and the return value of `insertMarker()`.
  - `apiVersion >= 3`: `writeLines()`; the return value of `writeLine()` (`undefined` on v2); the `sessionId`, `sourcePath`, `sourceLine`, and `sourceColumn` options; the `sessionId` argument of `insertMarker()` and `getSessionInfo()`; `debugSessionId` on the session info; standalone sessions (on v2, writes without a captured debug session are dropped).
- **Types:** no npm type package is published. Copy the declarations in [4.6](#46-type-declarations-copy-into-your-project) into your project.

### 4.2 Members at a glance

| Member | Kind | Summary |
| --- | --- | --- |
| `apiVersion` | `number` (`3`) | Contract version. |
| `onDidWriteLine` | `Event<SaropaLineEvent>` | Fires for every line written to a capture session (including markers and summary lines). |
| `onDidSplitFile` | `Event<SaropaSplitEvent>` | Fires when the log continues in a new part file. |
| `onDidStartSession` | `Event<SaropaSessionEvent>` | Fires when a capture session starts. |
| `onDidEndSession` | `Event<SaropaSessionEvent>` | Fires when a capture session stops, before its file is finalized. |
| `getSessionInfo(sessionId?)` | method | Snapshot of the session a write would go to, or `undefined`. |
| `writeLine(text, options?)` | method | Writes a line; returns what happened to it (v3). |
| `writeLines(lines, options?)` | method (v3) | Writes several lines; returns one outcome per entry. |
| `insertMarker(text?, sessionId?)` | method | Writes a visual marker; returns a marker id (v2). |
| `registerIntegrationProvider(provider)` | method | Adds header, streaming, metadata, and sidecar contributions. Returns a `Disposable`. |
| `getDailySummary(date)` | async method | One calendar day of sessions, severity counts, and signals. |
| `getSignalDelta(since, until?)` | async method (v2) | New and resolved error, warning, and performance signals between markers. |

### 4.3 Events

#### `onDidWriteLine: vscode.Event<SaropaLineEvent>`

Fires after a line has actually been written to the log file. Covers DAP output, API-written lines, lines streamed by integration providers (such as `adb logcat`), markers (`isMarker: true`, category `marker`), and the flood and spam summary lines (category `system`).

```typescript
context.subscriptions.push(api.onDidWriteLine((line) => {
    if (line.isMarker) { return; }
    if (line.sourcePath) {
        console.log(`${line.category} ${line.sourcePath}:${line.sourceLine} ${line.text}`);
    }
    if (line.watchHits?.length) {
        console.log(`Watch pattern hit: ${line.watchHits.join(', ')}`);
    }
}));
```

`text` is the raw line text without the `[time] [category]` prefix. `lineCount` is the session's running count of captured lines. `sourcePath` / `sourceLine` are set for DAP output events that carried a source location and for API lines written with those options. `watchHits` lists the user's watch patterns that matched.

#### `onDidSplitFile: vscode.Event<SaropaSplitEvent>`

```typescript
api.onDidSplitFile(({ newUri, partNumber, totalParts }) => {
    console.log(`Log continues in ${newUri.fsPath} (part ${partNumber}, ${totalParts} total)`);
});
```

#### `onDidStartSession` / `onDidEndSession: vscode.Event<SaropaSessionEvent>`

```typescript
api.onDidStartSession((s) => {
    console.log(`Capture started for ${s.projectName} (${s.debugAdapterType}) -> ${s.fileUri?.fsPath}`);
});
api.onDidEndSession((s) => {
    console.log(`Capture ended: ${s.debugSessionId}`);
});
```

`debugSessionId` is the VS Code `DebugSession.id`, or, for a standalone session, an id starting with `saropa-api-standalone-` (with `debugAdapterType` `saropa-api`). `projectName` is the workspace folder name. `fileUri` is the log file of the session named by the event.

- `onDidStartSession` fires once for each capture session that opens its own log file. It does not fire for a debug session that shares another session's log (for example the child of a Flutter or compound launch) or whose capture was skipped.
- `onDidEndSession` fires once when such a session stops, **before** the file is finalized, so the file can still be missing its last lines and footer. It also fires when capture is turned off. It does not fire when the extension deactivates.
- On hosts older than v3 these events fire per debug session and `fileUri` is not reliable.

### 4.4 Methods

#### Which session a call targets

`writeLine()`, `writeLines()`, `insertMarker()`, and `getSessionInfo()` share one rule:

1. The `sessionId` you pass (v3). An unknown or stopped id is never redirected to another session.
2. Otherwise, the capture of the debug session focused in VS Code.
3. Otherwise, the most recently started capture session.
4. Otherwise (nothing is being captured), writes and markers open a [standalone session](#standalone-sessions-v3). `getSessionInfo()` returns `undefined` and opens nothing.

#### `getSessionInfo(sessionId?: string): SaropaSessionInfo | undefined`

Describes the session that a write with the same `sessionId` would go to, or `undefined` if there is none. `debugSessionId` (v3) can be passed back as `sessionId` to keep later writes in that session after the user focuses another one.

```typescript
const info = api.getSessionInfo();
if (info) {
    console.log(`Writing to ${info.fileUri?.fsPath}, ${info.lineCount} lines, paused=${info.isPaused}`);
}
```

`undefined` does not mean a write will be lost: with no `sessionId`, `writeLine()` opens a standalone session.

#### `writeLine(text: string, options?: WriteLineOptions): SaropaWriteLineOutcome`

- Never throws. The return value (v3) says what happened:

| Outcome | Meaning |
| --- | --- |
| `'written'` | Accepted into the log file and live viewer. |
| `'queued'` | A standalone session is opening; the line is written, in order, when it is ready. Exclusion, flood, and spam rules apply then. If the session cannot be opened, the line is dropped and the output channel says so. |
| `'noSession'` | The given `sessionId` is unknown or stopped, or no workspace folder is open. |
| `'disabled'` | `saropaCapture.enabled` is `false`. |
| `'paused'` | The target session is paused. |
| `'excluded'` | An exclusion pattern matched. |
| `'floodSuppressed'` | Dropped by identical-line flood protection. |
| `'spamSuppressed'` | Absorbed into a spam-burst summary. |

- Later versions may add outcomes; handle unknown strings.
- Trailing newlines are trimmed; remaining `\n` / `\r\n` split the text into separate lines. An empty string writes a blank line. For multi-line text the outcome is `'written'` if at least one line was written, otherwise the first line's outcome.
- `options.category` defaults to `'console'`. Any string is allowed; it is written as `[category]` and becomes a value in the viewer's category filter. `'stderr'` lines are shown as errors only when the user enables `saropaCapture.stderrTreatAsError`.
- `options.timestamp` defaults to now. It sets the `[HH:MM:SS.mmm]` stamp; lines are still written in call order.
- `options.sessionId` (v3) selects the session.
- `options.sourcePath`, `sourceLine`, `sourceColumn` (v3, 1-based) attach a source location. With both a path and a line, the live viewer appends a clickable link (unless the text already contains a file link). With `saropaCapture.includeSourceLocation` on, `[file.ext:line:col]` (file name only) is also written to the file. Use absolute paths.

```typescript
const outcome = api.writeLine('Error: request failed', {
    category: 'my-extension',
    timestamp: requestFinishedAt,
    sourcePath: '/home/dev/app/src/client.ts',
    sourceLine: 88,
    sourceColumn: 12,
});
if (api.apiVersion >= 3 && outcome !== 'written' && outcome !== 'queued') {
    console.warn(`Line not captured: ${outcome}`);
}
```

#### `writeLines(lines: readonly string[], options?: WriteLineOptions): SaropaWriteLineOutcome[]` (v3)

Writes a batch with the same options, choosing the session once. Returns one outcome per entry, in order.

```typescript
const batch = ['[sync] started', '[sync] uploaded 3 files'];
if (api.apiVersion >= 3) {
    const outcomes = api.writeLines(batch, { category: 'my-extension' });
    console.log(outcomes.join(', '));
} else {
    batch.forEach((text) => api.writeLine(text, { category: 'my-extension' }));
}
```

#### `insertMarker(text?: string, sessionId?: string): string | undefined`

Writes a separator block into the log:

```text

--- MARKER: 3:04:05 PM — <text> ---

```

(The time uses the host's locale time format; without `text` only the time appears.) Returns an opaque marker id for `getSignalDelta()` (v2). Returns `undefined` when the given `sessionId` (v3) is unknown, capture is disabled, no workspace folder is open, or the session refuses the write. A marker id is valid only within the VS Code window that created it.

```typescript
const id = api.insertMarker('my-extension: deploy started');
```

#### `registerIntegrationProvider(provider: SaropaIntegrationProvider): vscode.Disposable`

Registers a provider that runs for every subsequent capture session. See [section 5](#5-metadata-headers-session-metadata-sidecar-files). Dispose the returned object to unregister. If the `id` is already registered, the new registration is ignored, a warning is written to the **Saropa Capture** output channel, and the returned `Disposable` does nothing (the original provider stays registered).

```typescript
context.subscriptions.push(api.registerIntegrationProvider({
    id: 'my-extension',
    isEnabled: () => true,
    onSessionStartSync: () => [{ kind: 'header', lines: ['My Extension:  v1.4.0 (profile=dev)'] }],
}));
```

#### `getDailySummary(date: string): Promise<SaropaDailySummary | undefined>`

`date` is `YYYY-MM-DD`, interpreted in local time. Reads the log directories of every workspace folder from disk (it does not need an active session). Results are cached per date until something in a log directory, the workspace folders, or the settings change. Returns `undefined` for a malformed date, no open workspace folder, or a day with no non-trashed sessions.

```typescript
const summary = await api.getDailySummary('2026-12-10');
if (summary) {
    console.log(summary.headline, summary.counts); // { sessions, errors, warnings, signals }
    for (const t of summary.trouble) {
        if (t.command) { await vscode.commands.executeCommand(t.command, t.args); }
    }
    if (summary.openCommand) { await vscode.commands.executeCommand(summary.openCommand); }
}
```

`tool` is always `'saropa-capture'`. Sessions are counted as logical sessions (split parts and grouped files count once).

#### `getSignalDelta(sinceMarkerId: string, untilMarkerId?: string): Promise<SaropaSignalDelta | undefined>` (v2)

Compares the log between two markers (or from one marker to now) against the log before the first marker.

- `newSignals`: error, warning, and performance signals inside the window that did not appear earlier in the session (up to 50,000 lines of history are compared).
- `resolvedSignals`: signals that occurred in an equal-length stretch immediately before the marker and did not occur inside the window. A window with no output resolves nothing.
- Only error, warning, and performance signals are covered. SQL, network, memory, ANR-risk, and database-advisor signals never appear here.
- Returns `undefined` when an id is unknown (for example from a previous window), a marker never reached the file, or the two ids come from different capture sessions.

```typescript
if (api.apiVersion >= 2) {
    const start = api.insertMarker('my-extension: build');
    await runBuild();
    const end = api.insertMarker('my-extension: build done');
    if (start && end) {
        const delta = await api.getSignalDelta(start, end);
        delta?.newSignals.forEach((s) => console.log('New:', s.label, s.detail ?? ''));
        delta?.resolvedSignals.forEach((s) => console.log('Resolved:', s.label));
    }
}
```

Each item's `command` / `args` open the matching entry in the Signals panel. A signal first seen in a still-running session may have no entry to open until that session ends.

### 4.5 Timing rules

- With no debug session and no capture running, the first write opens a standalone session and returns `'queued'`. Nothing needs to be buffered by the caller.
- While capture is paused or disabled, lines are dropped, not queued. The outcome says so.
- With several captures running, pass `sessionId` to pin writes to one of them.
- Event handlers run on the extension host. Keep them fast; `onDidWriteLine` can fire thousands of times per second.

### 4.6 Type declarations (copy into your project)

These mirror `src/api-types.ts` in the Saropa Capture repository, which imports only the `vscode` types and can also be copied verbatim. The one difference below: `apiVersion` is typed `number`, because the installed version can be older.

```typescript
// saropa-log-capture-api.d.ts
import type * as vscode from 'vscode';

export interface SaropaLineEvent {
    readonly text: string;
    readonly isMarker: boolean;
    readonly lineCount: number;
    readonly category: string;
    readonly timestamp: Date;
    readonly sourcePath?: string;
    readonly sourceLine?: number;
    readonly watchHits?: readonly string[];
}

export interface SaropaSplitEvent {
    readonly newUri: vscode.Uri;
    readonly partNumber: number;
    readonly totalParts: number;
}

export interface SaropaSessionEvent {
    readonly debugSessionId: string;
    readonly debugAdapterType: string;
    readonly projectName: string;
    readonly fileUri?: vscode.Uri;
}

export interface SaropaSessionInfo {
    readonly isActive: boolean;
    readonly isPaused: boolean;
    readonly lineCount: number;
    readonly fileUri?: vscode.Uri;
    readonly debugAdapterType?: string;
    readonly projectName?: string;
    /** apiVersion >= 3. Pass as `sessionId` to pin later writes to this session. */
    readonly debugSessionId?: string;
}

export interface WriteLineOptions {
    /** Default 'console'. Any string; becomes the [category] in the log. */
    readonly category?: string;
    /** Default new Date(). */
    readonly timestamp?: Date;
    /** apiVersion >= 3. Session to write to. */
    readonly sessionId?: string;
    /** apiVersion >= 3. Source file of the line. */
    readonly sourcePath?: string;
    /** apiVersion >= 3. 1-based. */
    readonly sourceLine?: number;
    /** apiVersion >= 3. 1-based. */
    readonly sourceColumn?: number;
}

/** Result of a write (apiVersion >= 3). Later versions may add values. */
export type SaropaWriteLineOutcome =
    | 'written'
    | 'queued'
    | 'noSession'
    | 'disabled'
    | 'paused'
    | 'excluded'
    | 'floodSuppressed'
    | 'spamSuppressed';

/** Open view of the saropaCapture.* settings. Not a stable contract. */
export type SaropaCaptureConfigSnapshot = { readonly [key: string]: unknown };

export interface SaropaSessionContext {
    readonly date: Date;
    readonly projectName: string;
    readonly debugAdapterType: string;
    readonly configurationName: string;
    readonly configuration: vscode.DebugConfiguration;
    readonly vscodeVersion: string;
    readonly extensionVersion: string;
    readonly os: string;
    readonly workspaceFolder: vscode.WorkspaceFolder;
    /** Git and machine details. Informational, not a stable contract. */
    readonly devEnvironment?: unknown;
}

export interface SaropaIntegrationContext {
    readonly sessionContext: SaropaSessionContext;
    readonly workspaceFolder: vscode.WorkspaceFolder;
    readonly config: SaropaCaptureConfigSnapshot;
    /** The "Saropa Capture" output channel. */
    readonly outputChannel: vscode.OutputChannel;
    /** Saropa Capture's own extension context; not set at session end. */
    readonly extensionContext?: vscode.ExtensionContext;
}

export interface SaropaIntegrationEndContext extends SaropaIntegrationContext {
    readonly logUri: vscode.Uri;
    readonly baseFileName: string;
    readonly sessionStartTime: number;
    readonly sessionEndTime: number;
    readonly logDirUri: vscode.Uri;
    readonly debugProcessId?: number;
}

export interface SaropaHeaderContribution {
    readonly kind: 'header';
    readonly lines: readonly string[];
}

export interface SaropaMetaContribution {
    readonly kind: 'meta';
    readonly key: string;
    readonly payload: unknown;
}

export interface SaropaSidecarContribution {
    readonly kind: 'sidecar';
    readonly filename: string;
    readonly content: string | Uint8Array;
    readonly contentType?: 'utf8' | 'json';
}

export type SaropaContribution =
    | SaropaHeaderContribution
    | SaropaMetaContribution
    | SaropaSidecarContribution;

export interface SaropaStreamingWriter {
    writeLine(text: string, category: string, timestamp?: Date): void;
}

export interface SaropaIntegrationProvider {
    readonly id: string;
    isEnabled(context: SaropaIntegrationContext): boolean | Promise<boolean>;
    onSessionStartSync?(context: SaropaIntegrationContext): SaropaContribution[] | undefined;
    onSessionStartAsync?(context: SaropaIntegrationContext): Promise<SaropaContribution[] | undefined>;
    onSessionStartStreaming?(context: SaropaIntegrationContext, writer: SaropaStreamingWriter): void;
    onProcessId?(processId: number): void;
    onSessionEnd?(context: SaropaIntegrationEndContext): Promise<SaropaContribution[] | undefined>;
}

export interface SaropaDailyTroubleItem {
    readonly label: string;
    readonly detail?: string;
    readonly command?: string;
    readonly args?: unknown;
}

export interface SaropaDailySummary {
    readonly tool: 'saropa-capture';
    readonly date: string;
    readonly headline: string;
    readonly counts: Record<string, number>;
    readonly trouble: readonly SaropaDailyTroubleItem[];
    readonly openCommand?: string;
}

export interface SaropaSignalDelta {
    readonly newSignals: readonly SaropaDailyTroubleItem[];
    readonly resolvedSignals: readonly SaropaDailyTroubleItem[];
}

export interface SaropaLogCaptureApi {
    readonly apiVersion: number; // 3 in the current release
    readonly onDidWriteLine: vscode.Event<SaropaLineEvent>;
    readonly onDidSplitFile: vscode.Event<SaropaSplitEvent>;
    readonly onDidStartSession: vscode.Event<SaropaSessionEvent>;
    readonly onDidEndSession: vscode.Event<SaropaSessionEvent>;
    getSessionInfo(sessionId?: string): SaropaSessionInfo | undefined;
    /** Returns undefined on hosts older than apiVersion 3. */
    writeLine(text: string, options?: WriteLineOptions): SaropaWriteLineOutcome;
    /** apiVersion >= 3 only. */
    writeLines(lines: readonly string[], options?: WriteLineOptions): SaropaWriteLineOutcome[];
    insertMarker(text?: string, sessionId?: string): string | undefined;
    registerIntegrationProvider(provider: SaropaIntegrationProvider): vscode.Disposable;
    getDailySummary(date: string): Promise<SaropaDailySummary | undefined>;
    /** apiVersion >= 2 only. */
    getSignalDelta(sinceMarkerId: string, untilMarkerId?: string): Promise<SaropaSignalDelta | undefined>;
}
```

---

## 5. Metadata: headers, session metadata, sidecar files

An integration provider returns `SaropaContribution` objects from its hooks. What each hook accepts:

| Hook | When it runs | `header` | `meta` | `sidecar` |
| --- | --- | --- | --- | --- |
| `onSessionStartSync` | Before the log file is created | Yes, inside the context header | Ignored | Ignored |
| `onSessionStartAsync` | Right after the file is created (not awaited) | Yes, appended to the log as a block when it resolves | Yes, saved at session end | Ignored |
| `onSessionEnd` | After the log file is closed (awaited) | Ignored | Yes | Yes |

Two more hooks return no contributions:

- `onSessionStartStreaming(context, writer)` runs once the log file is open. Call `writer.writeLine(text, category, timestamp?)` to stream lines into that session, for example from a child process, and stop the source in `onSessionEnd`. Streamed lines skip exclusions, flood protection, and spam suppression.
- `onProcessId(processId)` receives the debug target's process id when the debug adapter reports one. It is called on every registered provider that defines it, without consulting `isEnabled`.

`isEnabled(context)` gates every hook except `onProcessId`, and may return a `boolean` or a `Promise<boolean>`. With an async answer, `onSessionStartSync` runs after the answer arrives and its header lines are appended to the log just after the initial header. Externally registered providers are not affected by `saropaCapture.integrations.adapters` (that list only gates built-in adapters), so put any on/off switch for your integration in your own `isEnabled`.

A hook that throws or rejects is skipped and does not affect capture or other providers. The error is logged to the **Saropa Capture** output channel as `[<id>] <hook> failed: <message>`. This includes `onProcessId`.

Header and `meta` results from the start hooks that arrive after the session has ended are discarded. `onSessionEnd` runs for every session that ends, including when capture is turned off or the extension deactivates (on deactivate, Saropa Capture waits up to 4 seconds for all sessions to finish).

```typescript
let timer: ReturnType<typeof setInterval> | undefined;
context.subscriptions.push(api.registerIntegrationProvider({
    id: 'my-extension.heartbeat',
    isEnabled: async () => true,
    onSessionStartStreaming: (_ctx, writer) => {
        timer = setInterval(() => writer.writeLine('[heartbeat] alive', 'my-extension'), 60_000);
    },
    onProcessId: (pid) => console.log(`Debug target pid ${pid}`),
    onSessionEnd: async () => {
        clearInterval(timer);
        return undefined;
    },
}));
```

### 5.1 Header lines

```typescript
{ kind: 'header', lines: ['My Service:     https://staging.example.com', 'Feature flags:  checkout-v2, dark-mode'] }
```

Synchronous header lines are inserted into the context header after the built-in fields and before the closing `==========` divider, in provider registration order. Built-in providers register first. Align with the built-in format (label, colon, padding to column 16) for a clean header. The header is part of the log file text, so the user can read and search it.

### 5.2 Session metadata (`meta`)

```typescript
{ kind: 'meta', key: 'my-extension', payload: { buildId: '8812', commit: 'a1b2c3d', flags: ['checkout-v2'] } }
```

Stored in `<workspace>/<logDirectory>/.session-metadata.json`, a JSON map keyed by the log file's workspace-relative path (forward slashes). Your payload lands at `<entry>.integrations[<key>]`:

```json
{
  "reports/20261210/20261210_150405_my-app.log": {
    "integrations": {
      "my-extension": {
        "buildId": "8812",
        "commit": "a1b2c3d",
        "flags": ["checkout-v2"],
        "capturedAt": 1765379245123,
        "sessionWindow": { "start": 1765378845000, "end": 1765379245123 }
      }
    }
  }
}
```

- An object payload is shallow-copied and given `capturedAt` (session end, epoch ms) and `sessionWindow` (`start` / `end`, epoch ms). Those two names overwrite any same-named fields in your payload.
- Any other payload (string, number, boolean, array) is wrapped as `{ "value": <payload>, "capturedAt": …, "sessionWindow": … }`.
- If two contributions use the same `key`, the later one replaces the earlier one. Use a key unique to your extension (your extension name is a good choice).
- The payload must survive `JSON.stringify`.

### 5.3 Sidecar files

```typescript
async onSessionEnd(ctx) {
    return [{
        kind: 'sidecar',
        filename: `${ctx.baseFileName}.my-extension.json`,
        content: JSON.stringify(await collectSnapshot(), null, 2),
        contentType: 'json',
    }];
}
```

The file is written to `ctx.logDirUri` (the same folder as the log) under `filename`. String content is written as UTF-8; binary content is written as-is. Name sidecars `<baseFileName>.<your-id>.<ext>` so they sort next to the session's log. A failed write is logged as `Sidecar write failed (<filename>): <message>` and does not stop other providers.

### 5.4 End-of-session context

`onSessionEnd` receives `logUri` (the current part's log file), `baseFileName` (log file name without `.log`), `logDirUri`, `sessionStartTime` / `sessionEndTime` (epoch ms), and `debugProcessId` when the debug adapter reported one in a DAP `process` event. The log file is already closed and complete when this runs, so it is safe to read.

---

## 6. Formatting log lines

The viewer classifies and links lines from their text. These rules apply to every route (DAP output, `writeLine()`, logcat, and files opened in the viewer).

### 6.1 Clickable source links

A file reference becomes a link when it matches one of these two shapes:

| Shape | Example |
| --- | --- |
| `path.ext:line` or `path.ext:line:col` | `src/server/routes.ts:42:7` |
| `path.ext line:col` (Dart `package:stack_trace` format; column required) | `lib/main.dart 42:7` |

Rules, exactly as implemented:

- **Extension whitelist (case-sensitive):** `ts tsx js jsx mjs cjs dart py java go rs rb cpp cc c h hh hpp cs swift kt kts scala php lua ex exs r R vue svelte m mm`. Any other extension (`.log`, `.json`, `.yaml`, `.md`, `.html`, `.css`, `.sh`, `.TS`, and so on) is never linked.
- **Path characters:** letters, digits, `_`, `.`, `/`, `\`, `:`, `~`, `-`. A space or any other character ends the path, so paths containing spaces are not linked correctly (only the tail after the last space is taken).
- **What precedes the path** must not be one of those path characters. Put a space, `(`, `"`, or `[` before it. `error:src/a.ts:3` is read as the path `error:src/a.ts`.
- **URLs are not treated as files:** neither `host:8080` nor `http://localhost:3000/static/main.js:12:5` becomes a file link. Print a workspace path to link to source.
- **Clicking a link opens the file** at the line and column (line and column are 1-based):
  - Absolute paths starting with `/`, `\`, or a drive letter (`C:\...`, `C:/...`, UNC `\\server\share\...`) open that exact file.
  - `package:<name>/<rest>` (Dart) opens `<first workspace folder>/lib/<rest>`. Dependencies in the pub cache are not resolved.
  - Anything else is treated as relative to the **first workspace folder**. There is no search: a bare `routes.ts:42` opens `<workspace>/routes.ts`.
  - If the file does not exist, the click does nothing.
- `file://` URIs are not supported: `file:///C:/src/a.ts:3` is linked but resolved as a relative path and fails. Print plain paths.
- Paths without a line number are linked only on AI activity rows (categories starting with `ai-`), not on normal log lines.
- `http://` and `https://` URLs are linked separately and open in the browser.
- ANSI escape codes inside a path break the link. Color around the path, not through it.

Good:

```text
Error: config missing at src/config/load.ts:31:9
    at loadConfig (C:\work\app\src\config\load.ts:31:9)
    at main (/home/dev/app/dist/index.js:12:3)
#0      main (package:my_app/main.dart:14:5)
lib/widgets/cart.dart 88:12        CartView.build
thread 'main' panicked at src/main.rs:10:5
/home/dev/svc/handler.go:57 +0x1d
```

Not linked or not resolvable:

```text
see routes.ts                              (no line number)
File "/app/views.py", line 12, in index    (Python traceback format: no ":line" after the extension)
at Program.Main() in C:\src\Program.cs:line 42   (".cs:line 42" is not ".cs:42")
at com.acme.Cart.add(Cart.java:42)         (linked, but opens <workspace>/Cart.java)
C:\Program Files\app\main.ts:5             (space in path: only "Files\app\main.ts" is taken)
file:///C:/src/a.ts:3                      (file:// URI)
config/app.yaml:12                         (extension not in the whitelist)
```

API callers can also pass `sourcePath` and `sourceLine` to `writeLine()` (v3) instead of putting the location in the text.

To make your own diagnostics clickable in the text, print `<path relative to the workspace root or absolute>:<line>:<col>` with a space or parenthesis in front of it.

### 6.2 Severity detection

The viewer assigns one level per line: `error`, `warning`, `performance`, `todo`, `debug`, `notice`, `database`, or `info`. Rules are checked in this order (first match wins). The DAP category does not affect the level except for `stderr` with `saropaCapture.stderrTreatAsError` on (default off).

1. Flutter DevTools inspector chatter (`getLayoutExplorerNode`, `ext.flutter.inspector.`) is `debug`.
2. Category `stderr` is `error` when `saropaCapture.stderrTreatAsError` is on.
3. Drift database `SLOW <n>ms` / `REPEAT x<n>` annotations are `performance`; Drift SQL statement logs are `database`.
4. **Android logcat prefixes** at the start of the line, `E/Tag: …` or threadtime `12-10 15:04:05.123  1234  1250 E Tag: …`: `E`, `F`, `A` are `error`; `W` is `warning` (or `performance` when it also matches a performance rule); `V` and `D` fall back to `debug` after the error, performance, and todo checks. On logcat lines (any letter other than `E`, `F`, `A`, `W`) the error, performance, todo, debug, notice, head-tag, and database rules apply, but the warning keywords and warning phrases do **not**: an `I/` line is never classified as `warning`.
5. **Error** rules (see below).
6. **Head bracket tag** at the start of the line (see [6.3](#63-tags)).
7. Database vendor annotations at the start (`[Drift] …`, `[Isar] …`, `Sqflite: …`, and similar) are `database`.
8. Memory phrases (`Memory: <n>`, `memory usage`, `memory pressure`, `memory leak`, `leak detected`, and similar) without a Flutter/Dart context are `info`.
9. Warning keywords, structural warning phrases, performance, todo, debug, notice keywords, then generic SQL (`SELECT … FROM`, `INSERT INTO`, and so on) is `database`.
10. Otherwise `info`.

**Error** (`saropaCapture.levelDetection`, default `strict`):

| Matches in `strict` mode (default) | Example |
| --- | --- |
| `Error` or `Exception` (capitalized) followed by `:` `]` `!` or `(` | `Error: timeout`, `TypeError: x is undefined`, `StateError(…)` |
| Private Dart error types `_SomethingError` / `_SomethingException` | `_TypeError` |
| `Null check operator` | |
| `[error]`, `[exception]`, `[fatal]`, `[panic]` anywhere, any case | `[ERROR] disk full` |
| `Exception caught by` (Flutter banner) | |
| `[critical]`, `critical:`, `critical error(s)/failure(s)/exception(s)/fault(s)` | |
| Error keywords as whole words, any case (default `fatal`, `panic`) | `fatal: not a git repository` |

`loose` mode replaces the first rule with the words `error` or `exception` anywhere, any case (except phrases like "error handling", "error recovery", "error logging"). In `strict` mode a lowercase `error: something` is **not** an error. Write `Error:` or `[ERROR]`.

**Warning:** whole words `warn`, `warning`, `caution`, `fail`, `failed`, `failure` (any case), or the phrases `could not`, `couldn't`, `cannot`, `unable to`, `failed to` followed by a word (not `see`, `tell`, `think`, `know`, and similar).

**Performance:** `skipped <n> frames`, `gc pause|freed|concurrent`, `took <n>ms|s`, `duration: <n>ms|s`, or the keywords `perf`, `dropped frame`, `fps`, `framerate`, `jank`, `stutter`, `choreographer`, `doing too much work`, `anr`, `application not responding`, `slow operation`.

**Todo:** `TODO`, `FIXME`, `HACK`, `XXX`, `BUG`, `KLUDGE`, `WORKAROUND`. **Debug:** `breadcrumb`, `trace`, `debug`. **Notice:** `notice`, `note`, `important`.

Keyword lists are user-editable through `saropaCapture.severityKeywords`; the defaults are listed above. Structural rules cannot be changed.

Good:

```text
Error: payment gateway returned 502          → error
[ERROR] could not open socket                → error
E/MyApp: crash in worker                      → error
[WARN] retrying request (2/5)                 → warning
Warning: cache disabled                       → warning
[perf] checkout render took 840ms             → performance
[db] wrote 185 rows                           → database
[todo] remove legacy endpoint                 → todo
```

Pitfalls:

```text
error: payment failed      → warning in strict mode ("failed"), not error ("error:" is lowercase)
ERROR - payment failed     → warning in strict mode (no ":" after a capitalized "Error")
retrying after error       → info in strict mode; error in loose mode
I/flutter: warning: low disk → info (warning keywords are not applied to logcat I/ lines)
```

### 6.3 Tags

**Head bracket tag.** A `[TAG]` or `[TAG:metadata]` at the start of the line (after an optional logcat prefix, threadtime prefix, or Flutter `[log] ` prefix) sets the level when `TAG` (case-insensitive, the part before the first colon) is one of:

- **database:** `db` `database` `sql` `query` `drift` `isar` `sqlite` `sqlite3` `sqflite` `hive` `realm` `postgres` `mysql` `mongo` `mongodb` `dynamodb` `redis` `orm` `dao` `prisma` `sequelize` `migration` `rowcount`
- **error:** `err` `error` `fatal` `panic` `crash` `exception` `abort`
- **warning:** `warn` `warning` `caution` `deprecated` `retry` `fallback` `degraded`
- **performance:** `perf` `performance` `slow` `latency` `timing` `profile` `jank` `frame` `fps` `gc` `memory` `bench` `benchmark` `frame-stall`
- **todo:** `todo` `fixme` `hack` `xxx` `kludge` `workaround` `tech-debt`
- **notice:** `notice` `note` `important` `banner` `milestone` `lifecycle`
- **debug:** `debug` `trace` `verbose` `breadcrumb` `dump` `spew` `devlog`

A real error still wins over a tag (`[db] Error: lost connection` is `error`), and a tag wins over the keyword guesses (`[db] bulk insert failed` is `database`, not `warning`).

**Source tag chips.** The viewer groups lines into filterable "Message Tag" chips:

- A logcat tag (`I/MyService: …` gives `myservice`). For the generic tags `flutter`, `android`, and `System.err`, an ALL-CAPS first word of at least three characters (`CHECKOUT started`) or the first `[Tag]` in the message is used instead.
- A leading `[tag]` followed by whitespace (`[checkout] cart updated` gives `checkout`; `[db:phase 2] …` gives `db`).
- Otherwise the first `[Tag]` anywhere in the line that starts with a letter.

Tags that are mostly digits, look like times, dates, or hex ids, are shorter than 2 or longer than 64 characters are ignored. A chip appears once a tag has been seen at least twice. Recommended practice: start every line from one component with the same short, stable tag, for example `[auth]`, `[sync]`, `[api]`.

### 6.4 ANSI escape codes

ANSI codes are kept in the log file as-is. In the viewer:

- **Foreground colors are ignored** (`30`–`37`, `39`, `90`–`97`). Color never changes severity; use the text rules above.
- Rendered: bold (`1`), dim (`2`), italic (`3`), underline (`4`), their resets (`22`, `23`, `24`), background colors `40`–`47` and `100`–`107` (mapped to the VS Code terminal theme), 256-color and true-color backgrounds (`48;5;n`, `48;2;r;g;b`), background reset (`49`), and full reset (`0`).
- 256-color and true-color foreground sequences (`38;5;n`, `38;2;r;g;b`) are consumed and ignored like other foreground colors.
- Other CSI escape sequences (cursor movement, erase line) are removed.

### 6.5 Markers

Marker blocks (`--- MARKER: … ---`) come from `insertMarker()` or the **Saropa Capture: Insert Marker** command. A program cannot create a real marker by printing that text; printed text is an ordinary line.

### 6.6 Structured formats

There is no structured or JSON ingest format for live capture. A JSON line is stored and shown as text; severity, links, and tags come only from the text rules above. To attach structured data to a session, use a `meta` or `sidecar` contribution ([section 5](#5-metadata-headers-session-metadata-sidecar-files)).

### 6.7 Recommended line shape

```text
[<component>] <Level-word>: <message> (<path>:<line>:<col>) key=value
```

Examples:

```text
[auth] Error: token refresh failed (src/auth/refresh.ts:57:11) status=401
[sync] Warning: retrying upload, attempt=3
[perf] feed render took 912ms (lib/feed/feed_view.dart:120:7)
[checkout] order placed id=8812
```

---

## 7. Apps outside VS Code (CLI, server, mobile)

Saropa Capture runs only inside VS Code. It has **no network endpoint, socket, or HTTP ingest**, so a process cannot send logs to it directly. Options, best first:

1. **Run it under the VS Code debugger.** Add a `launch.json` configuration for your runtime (Node, Python, Go, Dart/Flutter, .NET, Java, and so on) and start it with F5. Everything the debug adapter reports as output is captured with full metadata. Prefer the adapter's internal Debug Console option over the integrated or external terminal option for program output (for example `"console": "internalConsole"` where the adapter supports it).
2. **Write a log file and tail it.** Have the process append to a file in the workspace (for example `logs/server.log`), list it in `saropaCapture.integrations.externalLogs.paths`, and add `externalLogs` to `saropaCapture.integrations.adapters`. Lines are saved as a sidecar of each capture session. A capture session must be running (a debug session, or a standalone session opened through the API), but the logged process does not need to be the one being debugged.
3. **Live view only.** Write `*.log` files in the workspace and use **Saropa Capture: Open Tailed File**. Viewer only; nothing is recorded as a session.
4. **Android devices and emulators.** During a Dart/Flutter debug session (or with `adbLogcat` listed in `saropaCapture.integrations.adapters` for other debug types), `adb logcat` output streams into the main log. Use logcat levels (`Log.e`, `Log.w`, …) and stable tags.
5. **Relay through an extension.** A companion VS Code extension can read your process's output however it likes (pipe, socket, file) and forward lines with `writeLine()`. No debug session is needed (v3).

For all of these, follow the line formatting rules in [section 6](#6-formatting-log-lines) so severities and links are detected. Write paths relative to the workspace root or as absolute paths on the machine where VS Code's workspace lives; paths from another machine or container will not resolve on click.

---

## 8. Complete example extension

`package.json` (optional dependency, so no `extensionDependencies`):

```json
{
  "name": "my-extension",
  "publisher": "acme",
  "engines": { "vscode": "^1.105.0" },
  "activationEvents": ["onStartupFinished"],
  "main": "./dist/extension.js"
}
```

`src/extension.ts`:

```typescript
import * as vscode from 'vscode';
import type {
    SaropaLogCaptureApi,
    SaropaIntegrationEndContext,
} from './saropa-log-capture-api'; // the declarations from section 4.6

const SAROPA_ID = 'saropa.saropa-log-capture';
const TAG = '[my-ext]';

let api: SaropaLogCaptureApi | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
    const ext = vscode.extensions.getExtension<SaropaLogCaptureApi>(SAROPA_ID);
    if (!ext) { return; } // Saropa Capture not installed: keep logging elsewhere.
    api = ext.isActive ? ext.exports : await ext.activate();
    if (!api) { return; }

    // 1. Metadata: a header line at start, structured metadata and a sidecar at end.
    context.subscriptions.push(api.registerIntegrationProvider({
        id: 'acme.my-extension',
        isEnabled: () => vscode.workspace.getConfiguration('myExtension').get<boolean>('shareWithSaropa', true),
        onSessionStartSync: () => [{
            kind: 'header',
            lines: [`My Extension:   v${context.extension.packageJSON.version} profile=dev`],
        }],
        onSessionEnd: async (ctx: SaropaIntegrationEndContext) => [
            { kind: 'meta', key: 'acme.my-extension', payload: { requests: 42, failures: 1 } },
            {
                kind: 'sidecar',
                filename: `${ctx.baseFileName}.my-extension.json`,
                content: JSON.stringify({ endpoints: ['/cart', '/checkout'] }, null, 2),
                contentType: 'json',
            },
        ],
    }));
}

/** Log one line. With nothing being captured, Saropa Capture (v3) opens a session for it. */
export function log(message: string): void {
    if (!api) { return; }
    const outcome = api.writeLine(`${TAG} ${message}`, { category: 'my-extension' });
    // Only v3 reports an outcome; on older hosts it is undefined.
    if (api.apiVersion >= 3 && outcome !== 'written' && outcome !== 'queued') {
        console.warn(`${TAG} not captured (${outcome}): ${message}`);
    }
}

// Usage:
// log('Error: upload rejected (src/upload/client.ts:88:12) status=413');
// log('[perf] index rebuild took 1840ms');
```

What the user then sees in the log file:

```text
=== SAROPA LOG CAPTURE — SESSION START ===
...
My Extension:   v1.4.0 profile=dev
==========================================

[15:04:07.311] [my-extension] [my-ext] Error: upload rejected (src/upload/client.ts:88:12) status=413
```

In the live viewer that line is an error, `src/upload/client.ts:88:12` is clickable, and `my-ext` appears as a tag chip once it has been seen twice. After the session ends, `<base>.my-extension.json` sits next to the log and `.session-metadata.json` contains the `acme.my-extension` entry.

---

## 9. Troubleshooting checklist

1. **What did `writeLine()` return?** (v3) The outcome names the reason a line was not written ([4.4](#44-methods)).
2. **Is the line in another session's log?** Without `sessionId`, writes go to the focused debug session's capture, else the most recent capture.
3. **Is capture on and not paused?** Check `saropaCapture.enabled` and the pause state. On hosts older than v3, a debug session must also be running.
4. **Is the category dropped?** With `saropaCapture.captureAll` off, DAP categories outside `saropaCapture.categories` are dropped. The output channel names each dropped category once.
5. **Is an exclusion hiding it?** Check `saropaCapture.exclusions`. The output channel names the matching pattern once.
6. **Is it a flood or spam pattern?** Look for `[FLOOD SUPPRESSED …]` or `[SPAM SUPPRESSED …]` lines near where the output should be.
7. **Is the program writing to a terminal instead of the Debug Console?** Switch the launch configuration to the internal console, or use routes D / E.
8. **Turn on `saropaCapture.diagnosticCapture`** and open the **Saropa Capture** output channel. Every DAP event appears with its fate. A line missing from this trace never reached the extension.
9. **Provider not contributing?** Look for `[<id>] … failed:` lines and for an `already registered` warning in the output channel.
10. **Link not clickable?** Check the extension whitelist, spaces in the path, the character before the path, and that relative paths are relative to the first workspace folder ([6.1](#61-clickable-source-links)).
11. **Wrong severity?** Use `Error:` or `[ERROR]` rather than lowercase `error:` (strict mode), or a head tag from [6.3](#63-tags).
12. **Remote window and `getExtension()` returns no exports?** Your extension must run in the same (workspace) extension host.

---

## 10. Limitations

- The API cannot stop or pause a capture session, and a debug capture cannot be started through it.
- Writing needs an open workspace folder. Lines written while capture is paused or disabled are dropped, not queued.
- `onDidEndSession` does not fire on deactivate. Providers' `onSessionEnd` does run on deactivate, but Saropa Capture stops waiting for it after 4 seconds.
- No network, socket, or HTTP ingest; no structured or JSON log format for live capture.
- External log and terminal output go to sidecar files, not the main log or live viewer stream.
- Terminal capture depends on a proposed VS Code API and is skipped where it is unavailable.
- Clicking a relative path resolves only against the first workspace folder; no search across folders, no pub-cache resolution for `package:` URIs, no `file://` URIs, no paths with spaces.
- ANSI foreground colors are not rendered and never affect severity.
- Sidecar contributions are only honored from `onSessionEnd`.
- `getSignalDelta()` covers error, warning, and performance signals only, and marker ids do not survive a window reload.
- The API is reachable only from extensions in the same extension host (workspace host in remote setups).
