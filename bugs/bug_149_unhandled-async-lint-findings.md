# Bug 149 — Async Calls: Failures Can Go Unnoticed (30 Lint Findings)

## Status: Open

## Severity: Low

No user-visible failure is confirmed; these are static lint findings. If one of these async calls rejects, the error may never be handled or reported.

## Problem

ESLint reports 30 places where a promise is not awaited or handled (`@typescript-eslint/no-floating-promises`, 9), or is passed where the caller ignores or does not expect a promise (`@typescript-eslint/no-misused-promises`, 21). Failures of these async calls can go unnoticed. None has been confirmed as a bug.

## Reproduction

1. In the repository root, run `npm run lint`
2. Filter the output for `no-floating-promises` and `no-misused-promises`

**Frequency:** Always

## Findings

Line numbers as of commit `7d817e73`.

- [ ] `src/commands-flow-map.ts:166` no-misused-promises
- [ ] `src/commands-session.ts:80` no-floating-promises
- [ ] `src/extension-activation-handlers.ts:135` no-misused-promises
- [ ] `src/extension-activation-handlers.ts:153` no-misused-promises
- [ ] `src/extension-activation-handlers.ts:170` no-misused-promises
- [ ] `src/extension-activation-handlers.ts:174` no-misused-promises
- [ ] `src/extension-activation-handlers.ts:183` no-misused-promises
- [ ] `src/extension-activation.ts:247` no-misused-promises
- [ ] `src/extension.ts:79` no-misused-promises
- [ ] `src/modules/search/log-search-ui.ts:105` no-misused-promises
- [ ] `src/modules/search/log-search-ui.ts:119` no-floating-promises
- [ ] `src/modules/session/session-lifecycle-finalize.ts:209` no-floating-promises
- [ ] `src/modules/session/session-lifecycle-finalize.ts:235` no-misused-promises
- [ ] `src/modules/session/session-lifecycle-init.ts:113` no-floating-promises
- [ ] `src/ui/panels/timeline-panel.ts:74` no-floating-promises
- [ ] `src/ui/panels/vitals-panel.ts:32` no-floating-promises
- [ ] `src/ui/panels/vitals-panel.ts:59` no-floating-promises
- [ ] `src/ui/provider/viewer-handler-wiring.ts:77` no-misused-promises
- [ ] `src/ui/provider/viewer-handler-wiring.ts:96` no-misused-promises
- [ ] `src/ui/provider/viewer-handler-wiring.ts:105` no-misused-promises
- [ ] `src/ui/provider/viewer-handler-wiring.ts:122` no-misused-promises
- [ ] `src/ui/provider/viewer-handler-wiring.ts:136` no-misused-promises
- [ ] `src/ui/provider/viewer-handler-wiring.ts:142` no-misused-promises
- [ ] `src/ui/provider/viewer-handler-wiring.ts:145` no-misused-promises
- [ ] `src/ui/provider/viewer-handler-wiring.ts:149` no-misused-promises
- [ ] `src/ui/provider/viewer-handler-wiring.ts:150` no-misused-promises
- [ ] `src/ui/shared/handlers/crashlytics-handlers.ts:137` no-floating-promises
- [ ] `src/ui/shared/handlers/crashlytics-handlers.ts:195` no-floating-promises
- [ ] `src/ui/viewer-panels/pop-out-panel-batch.ts:48` no-misused-promises
- [ ] `src/ui/viewer-panels/pop-out-panel-batch.ts:49` no-misused-promises
