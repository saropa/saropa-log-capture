# Extension API integration guide

## Summary

External developers lacked a self-contained guide for getting logs from their apps and VS Code extensions into Saropa Log Capture. [EXTENSION_API.md](../../../../EXTENSION_API.md) now provides one at the repository root.

## Coverage

- The capture model: capture exists only during a VS Code debug session; log file location and line format.
- Capture routes: debug adapter output, `writeLine()`, integration providers, external log tailing, terminal capture, `adb logcat`, and tailed files.
- Settings and filters that can drop output.
- The public extension API (version 2): acquisition, events, methods, timing rules, and copyable type declarations.
- Session metadata: header lines, `meta` entries, and sidecar files.
- Line formatting rules for source links, severity detection, tags, ANSI codes, and markers.
- Options for apps outside VS Code, a complete example extension, a troubleshooting checklist, and limitations.

## Accuracy corrections

Each statement was checked against the source and the guide was corrected to match.

| Topic | Behavior now documented |
| --- | --- |
| Provider errors | `isEnabled` and `onSessionEnd` must never throw. Unguarded calls can stop capture from starting or abort finalization. |
| Output channel | The channel is named "Saropa Capture". |
| `getSignalDelta` snippet | Uses optional-call syntax, matching the optional member in the type declarations. |
| Complete example | Buffered lines drain only while `getSessionInfo()` reports a `fileUri` and capture is not paused. `isActive: true` is documented as no guarantee that a write lands. |
| Session events | Fire per debug session, including child, aliased, and skipped starts. `fileUri` comes from the focused session and can be `undefined` or unrelated. |
| URL linking | A URL ending in a source file with a line number is turned into a file link that does not work. Only URL ports are skipped. |
| Async metadata | `meta` from `onSessionStartAsync` is lost if the log splits into parts. |
| Environment variables | `saropaCapture.redactEnvVars` is empty by default, so values are written in plain text. |
| Command titles | Match `package.nls.json`: "Pause/Resume Capture" and "Open external logs for this session". |
| Flood protection | The `[FLOOD SUPPRESSED]` summary precedes the line that is let through. |

## Verification

- All 15 TypeScript blocks in the guide (type declarations, snippets, and the complete example) were extracted and type-checked with the repository compiler using `--noEmit --strict` against the repository `vscode` types: no errors. Fragments were wrapped with declarations for their free variables.
- No test under `src/test` references `EXTENSION_API`, so no test is affected.
- No tests or builds were run, and no source code changed. Runtime behavior was confirmed by reading source, not by execution.

## Open source-code defects

The guide documents these as current behavior. None is fixed.

1. **Unguarded provider hooks** (`src/modules/integrations/registry.ts`): `runOnSessionStartAsync` does not catch a synchronous throw from `isEnabled`; `runOnSessionEnd` does not catch a throw or rejection from `isEnabled`, or a synchronous throw from `onSessionEnd`.
2. **Session events tied to the focused session** (`src/extension-lifecycle.ts`): the event `fileUri` is read from the focused debug session, and events fire for debug sessions that have no capture session of their own.
3. **URL linking** (`src/modules/source/source-linker.ts`): a URL ending in `file.ext:line` is linked as a file path.
4. **Async metadata lost on split** (`registry.ts`): pending async contributions are keyed by the log file path, which changes when the log splits.
5. **Duplicate provider ids silently ignored** (`registry.ts`, `src/api.ts`): no error is reported, and disposing the ignored registration unregisters the original provider with the same id.
6. **Array metadata spread into index keys** (`registry.ts`): an array `payload` becomes `{ "0": ..., "1": ... }`.
7. **256-color and true-color ANSI misparsed** (`src/modules/capture/ansi.ts`): each parameter is applied as a separate code, so a color component can set a background color.
8. **Incomplete public provider type** (`src/api-types.ts`): `SaropaIntegrationProvider` omits `onSessionStartStreaming` and `onProcessId`, which the registry calls.

## Update: API version 3

Commit 37bfcc16 changed the public API; the guide and the README Extension API section were updated to match.

All eight open source-code defects listed above are fixed:

1. Provider hooks are fault-isolated; a throw or rejection is logged and skipped (`onProcessId` throws are ignored without a log entry).
2. Session events fire only for real capture sessions and carry that session's own `fileUri`.
3. URLs are no longer turned into file links.
4. Async start metadata survives log splits.
5. A duplicate provider id logs a warning and returns a no-op disposable.
6. Array metadata is stored under `value`.
7. 256-color and true-color ANSI sequences are parsed as one unit.
8. The public provider type includes `onSessionStartStreaming` and `onProcessId`.

Observed while verifying, and documented in the guide as current behavior: providers' `onSessionEnd` does not run when capture is turned off or the extension deactivates (`stopAllSessions` in `src/modules/session/session-manager-actions.ts` only closes the log files).

Verification: all TypeScript blocks in the guide and the README Extension API block type-check with `tsc --noEmit --strict`; the guide's declarations are mutually assignable with `src/api-types.ts`; `verify-no-old-name.mjs` passes. No source code changed and no tests were run.
