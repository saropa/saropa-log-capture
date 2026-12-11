# Bug 150 — Lint clutter: unused code

## Status: Open

## Severity: Low

Cleanup only.

Lint output as reported by the tool. None of these is a confirmed defect.

Lint command:

```bash
cd D:/src/saropa-log-capture
npm run lint
```

Paths are relative to the repo root.

## 1. Unused variables and imports (3)

Remove them in code. Greying them out in the editor is not enough.

- [ ] `src/commands-comparison.ts:18` `comparisonMarkUri`
- [ ] `src/ui/provider/viewer-message-handler-actions.ts:91` `lineIdx`
- [ ] `src/ui/provider/viewer-message-handler-root-cause-ai.ts:24` `lineIdx`

## 2. Style nitpicks (0)

None of the listed style rules reported.
