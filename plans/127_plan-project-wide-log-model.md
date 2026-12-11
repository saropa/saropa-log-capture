# Plan 127 — Project-Wide Log Model

## Status: Not started (all stages below are Not started)

Created: 2026-12-10

<!-- cspell:disable -->

## Thesis

**Unify the model, not the bytes.**

Raw per-log `.log` files stay exactly as they are: immutable, append-only shards. They are crash-safe, retention-friendly, and readable by external tools. A small, persisted, project-wide **index** sits above them. Analysis runs on the index. Raw lines are loaded only on drill-down.

Merging everything into one global log file is explicitly rejected (see Non-goals and Wrong paths). One log file is one Flutter debug run, which is the unit the extension was built to wrap and persist. The run is a real boundary and stays; files are not merely a size workaround. Merging them would destroy that boundary and reintroduce the size problem. The model keeps the boundary and removes the myopia: the viewer presents all runs as one continuous Stream with the boundaries drawn as dividers (Stage 6).

## Problem

Projects produce huge numbers of logs, especially during builds. Individual files are massive and highly repetitive (the same lines, thousands of times, differing only in numbers, ids and timestamps).

One log file is one Flutter debug run. That boundary is correct and useful; the problem is that diagnosis stops at it. The viewer and the diagnosis tools treat one run as the whole world. That causes developer myopia: the developer reads one run at a time and never sees that the same problem has been in the last forty runs, or that a line first appeared three commits ago.

Cross-log analysis exists today, but it is a workaround stitched on after the fact: it recomputes from per-log fingerprints on every call and forgets everything when raw logs are hard-deleted. The owner also wants each project's CHANGELOG and git pull requests (PRs) brought in, so logs can be grouped and tagged by the change that produced them.

## Current state (verified by code survey)

Cite these paths when implementing; re-verify before building (plan headers and survey notes go stale).

### Logs and metadata

- Log layout: `<logDir>/<yyyymmdd>/<yyyymmdd>_<HHMMSS>_<project>.log`, with split parts `_002.log` (`src/modules/capture/log-session-helpers.ts`, `src/modules/capture/log-session-split.ts`). The header carries Git Branch / Git Commit (dirty) / Remote as text only.
- Central metadata `.session-metadata.json` is read-merged-written as a whole file on every save (`src/modules/session/session-metadata-io.ts`).
- `SessionMeta` (`src/modules/session/session-metadata.ts:25-142`) stores `integrations.git.commit` (short sha), `appVersion` (set at finalize), `debugTarget`, severity counts, and fingerprints. Branch and dirty flag are NOT in metadata.

### Fingerprints and cross-log analysis

- Fingerprints are computed at finalize by re-reading the raw file. Errors and warnings only (`isErrorLine`), capped at 30 per log. `normalizeLine` in `src/modules/analysis/error-fingerprint-pure.ts` maps numbers, uuids, hex and timestamps to placeholders; hash is FNV-1a 32-bit.
- A second, different exported `normalizeLine` exists in `src/modules/misc/line-normalize.ts` (name collision).
- There is no all-lines template miner and no per-log template counts.
- Cross-log aggregator (`src/modules/misc/cross-session-aggregator.ts`, `recurring-signal-builder.ts`) yields firstSeen / lastSeen / firstSeenVersion, trend and co-occurrence. It is recomputed O(logs) on every call. `metadata-loader.ts:56-63` re-reads the central JSON once PER log per call.
- Regression hint service (`src/modules/regression/regression-hint-service.ts:80-111`) runs the whole aggregator per hint. There is no persistent aggregate.
- Regression detector F7/F8 (`src/modules/signals/regression-detector.ts`) does set-difference of fingerprint hashes against the previous 10 logs.
- Compare: three-way (`src/modules/compare/session-compare.ts`), git baseline (`compare/git-baseline.ts`), log delta, debugging velocity.

### Retention

- `maxLogFiles` defaults to 0 (unlimited). Retention only trashes (`meta.trashed`).
- Hard delete (Empty Trash) calls `cleanupDeletedSessionMetadata`, which wipes fingerprints and the commit stamp. No history survives a hard delete.

### Precedents to copy

- `.saropa/cumulative-sql-index.json` (`db/cumulative-sql-fingerprint-index*.ts`): persisted, `schemaVersion`, `contributingLogs`, incremental merge at finalize, cold rebuild path.
- Trigram index at `.saropa/index/search/` (plan 029, shipped; files over 8 MiB skipped).

### Git and CHANGELOG

- Git access is `child_process` only (no `vscode.git` API).
- `git/changelog.ts` parses `## [x.y.z]` headings (no dates, no Unreleased, no bodies). `changelog-locate.ts` uses the `saropaCapture.changelogPaths` setting.
- `git/github-context.ts` uses `gh` for commit to PR (`commits/{sha}/pulls`), GitHub-only slug, 10 s timeout; used only by the analysis panel.
- There is no version to commit-range mapping and no per-log PR mapping.

### Log kinds and capture-side noise control

- `session-kind-classifier.ts` distinguishes project vs report only. `run-boundaries.ts` detects launch / hot restart / reload / exit in-log; they are not persisted. No build / run / test kind and no gradle or boilerplate phase segmentation.
- Flood control: `FloodGuard` (100 identical lines per second) and `SpamSuppressor` (one built-in pattern) run before write; write-side dedup is bypassed.

### Dependencies and budget

- No storage dependency (no sqlite). The dist ceiling is 12 MiB; current bundle is about 3.82 MiB.

### Related plans (reference, do not duplicate)

- 052 semantic capture (`[slc:event]`, not started): structured events will become another template source.
- 035 git baseline (shipped), 055 changelog in viewer (shipped), 029 trigram index (shipped).
- Cross-log analysis history docs under `plans/history/`.
- 108 suite front door (cross-project scope belongs there).

## Design constraints

- New modules are split to respect the hard limits: files at most 300 lines of code, functions at most 30 lines, at most 4 parameters, nesting at most 3 levels. Each stage lists its modules as separate small files.
- Follow `plans/guides/terminology.md`: user-facing text says "log", never "session". Internal code may keep `session`.
- Follow `plans/guides/style-guide.md` for all UI.
- Every new setting follows the settings pipeline and all-locale NLS rules. Runtime l10n adds English source keys only; the machine-translation step is operator-run, never part of this plan.
- Prefer deletion over addition: where the index supersedes a module, the module becomes a thin reader or is removed (stated per stage).

---

## Stage 0 — Foundations and debt

Status: Not started

**Goal.** Remove the three defects that would corrupt or slow everything built on top.

**Work.**

1. Persist branch, dirty flag and full commit sha in `SessionMeta`. The git adapter already collects them; they are only written to the text header today.
2. Rename one of the two exported `normalizeLine` functions so the name collision disappears. The index stages depend on knowing exactly which normalization is in use.
3. Fix `metadata-loader.ts` so the central JSON is loaded once per call, not once per log.

**Touch list.**

- `src/modules/session/session-metadata.ts` (fields), `session-metadata-io.ts` (write path)
- The git integration adapter that builds the header (`src/modules/integrations/` git provider)
- `src/modules/analysis/error-fingerprint-pure.ts` or `src/modules/misc/line-normalize.ts` (rename) plus all importers
- `src/modules/misc/metadata-loader.ts`

**Acceptance.**

- A finalized log's metadata contains branch, dirty flag and full sha; older logs without them load without error.
- Exactly one exported `normalizeLine` per name across `src/`; `npm run check-types` clean.
- Loading N logs reads the central metadata file once (assert with a read counter).

**Tests.** Metadata round-trip with and without the new fields; loader read-count test; existing fingerprint tests pass unchanged after the rename.

---

## Stage 1 — Template mining

Status: Not started

**Goal.** Collapse massive, repetitive logs into a small set of line templates with counts, so repetition becomes data instead of noise.

**Design.**

- Drain-style streaming miner: fixed-depth prefix tree keyed by token count and leading tokens, similarity threshold to merge into an existing template, wildcard tokens for variable positions.
- Bounded by a memory budget, not a fixed template count:
  - Streaming over lines; memory is O(distinct templates), independent of file size.
  - The miner self-accounts its table's byte footprint (estimated bytes per template: text + slots + counters). It does not rely on `process.memoryUsage()`: the extension host is shared with other extensions, so process-level numbers cannot attribute memory to this miner.
  - Near budget, graceful degradation in this order: (a) coarsen clustering (raise the merge similarity tolerance) to merge near-duplicates; (b) fold the least-frequent templates into an "other" bucket with counts preserved. Never crash, never drop counts; the raw file remains authoritative for exact lines.
  - The budget is an internal constant (single source of truth, one exported constant used by the miner and its test).
- Pre-tokenizer reuses the normalization in `error-fingerprint-pure.ts` (numbers, uuid, hex, timestamps to placeholders) so template ids and error fingerprints stay consistent.
- Runs at finalize over the raw file, honoring the existing scanner line cap for huge files. Incremental update during capture only where it is cheap (per batch, no re-read).
- Output per log: template id (stable hash of template text), template text, count, first and last line offset, severity, first and last timestamp.
- Raw lines stay authoritative. Risk: false merges (two different messages collapsed into one template). Mitigation: every template shows its example raw lines, one click away; the miner keeps up to 3 example line offsets per template.

**Touch list (new, each under 300 lines).**

- `src/modules/analysis/template-miner/drain-tree.ts`
- `src/modules/analysis/template-miner/template-tokenizer.ts`
- `src/modules/analysis/template-miner/template-miner.ts` (public API, streaming)
- `src/modules/analysis/template-miner/template-types.ts`
- Finalize hook in the session finalize path (calls the miner after fingerprints)

**Acceptance.**

- A repetitive fixture log of 100k lines yields a small template set and counts sum to the line count.
- A synthetic high-cardinality stream keeps the miner's self-accounted footprint under the budget constant and total counts are preserved (including counts folded into the "other" bucket).
- Memory stays flat across fixture sizes (footprint independent of line count).
- Identical input produces identical template ids (deterministic).
- Lines containing differing numbers, uuids and hex merge; lines with differing words do not.

**Tests.** Pure `node:test` files: tokenizer, tree merge and non-merge cases, budget degradation (coarsening then "other" fold) with count preservation, determinism, example-offset retention.

---

## Stage 2 — Project index

Status: Not started

**Goal.** A persisted, incrementally maintained project-wide store so analysis stops recomputing and history survives raw-log deletion.

**Design.**

- Location: `.saropa/index/project/`, modeled on `cumulative-sql-fingerprint-index`: `schemaVersion`, `contributingLogs`, incremental merge at finalize, cold rebuild path when the schema changes or the file is corrupt.
- Per-log shard: one small JSON file per log (template counts, fingerprints, kind, commit, branch, version, time span, pointer to raw log, `rawDeleted` flag).
- Project catalog: aggregates templates and signatures across shards with firstSeen / lastSeen / logCount / rate / first and last commit / first and last version. Stored as JSON (catalog) plus JSONL (append-only change log) so a crash mid-write never loses a shard.
- The catalog is bounded by a byte budget (internal constant, self-accounted like the Stage 1 miner) with the same degradation order: coarsen near-duplicate templates first, then fold least-frequent templates into an "other" bucket with counts preserved. Never drop counts.
- History survives hard delete of raw logs: Empty Trash marks the shard pointer `rawDeleted`; template and signature data stays. `cleanupDeletedSessionMetadata` stops wiping history.
- Storage decision: JSON and JSONL, no new dependency. Reasons: precedent in the repo, zero bundle cost, no native module to ship per platform. Rejected alternative: SQLite or sql.js. sql.js adds a WASM payload to a bundle with a hard ceiling, and a native module breaks the per-platform VSIX story; neither is needed at the catalog sizes expected (thousands of shards, tens of thousands of templates).
- Consumers migrate to the index:
  - `cross-session-aggregator.ts` and `recurring-signal-builder.ts` become thin readers of the catalog.
  - `regression-detector.ts` (F7/F8) reads the catalog for "never seen before" and "absent since" instead of diffing the previous 10 logs.
  - `regression-hint-service.ts` reads the catalog; the per-hint full aggregation is removed.
  - `metadata-loader.ts` N-read path is retired once nothing needs per-log re-reads.
- Concurrency: writes go through one serialized writer; the central-metadata whole-file write risk is not copied (shards are separate files).

**Touch list (new, each under 300 lines).**

- `src/modules/index/project/project-index-types.ts`
- `src/modules/index/project/project-index-shard.ts`
- `src/modules/index/project/project-index-catalog.ts`
- `src/modules/index/project/project-index-merge.ts`
- `src/modules/index/project/project-index-rebuild.ts`
- `src/modules/index/project/project-index-reader.ts`
- Edits: the three consumers above, finalize hook, trash cleanup

**Acceptance.**

- After finalize, the shard and catalog contain the log's templates; a second call to any consumer performs zero raw-file reads.
- Deleting the catalog triggers a cold rebuild from shards, and rebuilding from raw logs reproduces equivalent shards (cold path).
- Hard-deleting a raw log keeps its templates in the catalog and marks the shard `rawDeleted`.
- Corrupt shard or catalog does not throw into the activation path; it logs to the output channel and rebuilds.
- Consumers return the same F7/F8 results as before on the existing fixtures.

**Tests.** Merge idempotence (merging the same shard twice is a no-op), schema-version rebuild, corruption recovery, hard-delete survival, consumer parity with existing aggregator and detector tests.

---

## Stage 3 — Log kinds and phases

Status: Not started

**Goal.** Log kind and phase become a filter facet and grouping tag. Nothing is hidden by default.

**Design.**

- Extend `session-kind-classifier.ts` to classify build, run and test (keep project and report). Signals: debug configuration type, task name, launch boilerplate, build-tool prefixes (gradle, xcodebuild, flutter build, tsc, esbuild).
- Persist run boundaries from `run-boundaries.ts` (launch, hot restart, reload, exit) into the shard instead of detecting them only in-viewer.
- Phase segmentation inside a log: build tool output, launch boilerplate, runtime. Stored as offset ranges in the shard.
- Kind (build / run / test) and phase are a filter facet and grouping tag only. Build logs are not hidden anywhere by default; build failures are first-class issues in the Issues view like any other.
- Raw build logs are captured at full fidelity, same as today.
- Optional lens: compare a build against the last successful build (same project, kind build, no error templates). This is a lens the user turns on, never a default filter.

**Touch list.**

- `src/modules/session/session-kind-classifier.ts`
- `src/modules/capture/run-boundaries.ts` (persist)
- New: `src/modules/analysis/phases/phase-segmenter.ts`, `phase-rules.ts`
- Shard schema (additive field, bump `schemaVersion` with migration)

**Acceptance.**

- Fixture logs for gradle, flutter run, and test run classify correctly.
- Build failure templates appear in catalog queries and the Issues view by default, tagged with their kind; filtering by kind narrows the result.
- Phase ranges cover the log without overlap.

**Tests.** Classifier table test per tool; phase segmentation on fixtures; kind facet filter and grouping; optional last-successful-build lens selects the latest successful build.

---

## Stage 4 — Git and CHANGELOG overlay

Status: Not started

**Goal.** Order logs by change history and narrow a regression to a commit range. Local only, no network.

**Design.**

- Map CHANGELOG versions to commit ranges: tag `v{version}` when present; otherwise resolve the changelog heading's introducing commit with `git log -S`/path history on the changelog file. Extend `git/changelog.ts` only as needed (headings stay the source).
- Order logs by commit ancestry, not by time, so branches interleave correctly.
- Suspect commit range for a signature: last commit where it was seen absent, to first commit where it was seen present (a log-driven bisect). Shown as a range with the commit count, never as a single blamed commit.
- All git calls via the existing `child_process` helpers with timeouts; failure degrades to time ordering.

**Touch list (new, each under 300 lines).**

- `src/modules/git/version-commit-map.ts`
- `src/modules/git/commit-order.ts`
- `src/modules/index/project/suspect-range.ts`
- Small edits: `git/changelog.ts`, `changelog-locate.ts`

**Acceptance.**

- A fixture repo with tags maps each changelog version to a commit range; without tags falls back to the heading-introducing commit.
- Suspect range for a fixture signature equals the expected absent-to-present commit pair.
- With git unavailable, ordering falls back to time and no error surfaces to the user.

**Tests.** Temp-repo fixtures for tagged and untagged cases, merge-commit ordering, detached head, missing git.

---

## Stage 5 — PR enrichment

Status: Not started

**Goal.** Attach the pull request that introduced a suspect commit.

**Design.**

- Optional. Uses the existing `gh` path in `git/github-context.ts` (`commits/{sha}/pulls`).
- Commit to PR results are cached in the project index so each commit is queried at most once.
- DECIDED: PR lookup is on by default when `gh` is installed and authenticated; silent no-op otherwise (no prompt, no error toast).
- Stated limit: GitHub only (other hosts are not supported by this stage).

**Touch list.**

- `src/modules/git/github-context.ts` (extract a cache-friendly lookup)
- New: `src/modules/index/project/pr-cache.ts`
- Setting to turn PR enrichment off (default on; NLS in all locale files)

**Acceptance.**

- With `gh` unavailable, enrichment returns nothing and the Issues view still renders.
- A second lookup of the same commit makes zero `gh` calls.
- The 10 s timeout is honored without blocking the viewer.

**Tests.** Stubbed `gh` runner: success, missing binary, unauthenticated, timeout, cache hit.

---

## Stage 6 — Viewer: the Stream

Status: Not started

**Goal.** A new default view, **Stream**, shows every run of the project as one uninterrupted column, oldest at the top and the live run at the bottom, like terminal scrollback. Diagnosis no longer stops at the run boundary. Stream is a single column: no list plus detail layout, no range selection, no pattern table, no tab strip, no kind dropdown as primary UI.

**Placement.** Stream is the TOP item of the left icon rail, above Logs, and is shown by default. Logs stays as the file list for finding and managing runs.

**Stream behavior.**

- Run dividers: one thin divider line per run showing run name, time, commit and version. Scrolling crosses runs seamlessly.
- CHANGELOG versions and PRs: same divider style, placed chronologically in the stream (uses Stage 4 commit order and Stage 5 PR data; when those are absent the dividers for them are simply not drawn).
- Repetition folds: content identical or matching earlier runs (launch boilerplate, build output) folds to one line such as "same as previous 12 runs (340 lines)"; click expands it. Only what differs stays open. Matching uses the Stage 1 templates and the Stage 2 catalog.
- Existing filters, search and level toggles apply across the whole stream, through the single composable filter pattern.
- The live run is the end of the stream. Auto-follow at the bottom works like today's tail.
- Clicking a run in Logs jumps the Stream to that run's divider.
- Issues (cross-run problem recognition: the same error across runs is one problem, with first run, latest run and suspect commit or PR) surface in the existing Signals panel, not as a new tab in Stream. Signals stay passive and hidden by default until the feature proves its value.
- Prefer command palette and settings over new widgets.

**Main engineering risk: lazy cross-file loading.** Rendering the whole project at once is impossible, so the Stream must hold only a window of runs in memory.

- Runs load lazily as the viewport approaches them and unload when far out of view.
- Loaded content is bounded by a memory budget: an internal constant (single source of truth, shared with its test), self-accounted in bytes like the Stage 1 miner and Stage 2 catalog, not read from `process.memoryUsage()`. Never load all files at once.
- Unloaded runs keep a placeholder with a known height, taken from the index (line count and fold state), so the scroll extent is stable.
- Existing virtual scrolling and prefix-sum heights extend across files: one prefix-sum array over all runs, with placeholder heights corrected when a run loads. Scroll position is anchored to the line in view when a run above it loads or unloads, so the view never jumps.
- Jump to a run (from Logs) loads the target run and its neighbors first, then scrolls.
- Eviction order: farthest from the viewport first; the live run and the run being jumped to are never evicted.

**Filter pattern compliance.** Follows `.claude/rules/global.md`: store classification on the line item in `addToData()`; set filter flags (for example `item.foldedAsRepeat`); `calcItemHeight()` is the single source of truth for visibility; call `recalcHeights()` then `renderViewport(true)`; set initial height correctly at birth; never manipulate heights directly. Dividers (run, version, PR) are markers and are never filtered or folded away. Folded repetition lines are not markers and respect the flags.

**Code limits.** Every new file at most 300 lines of code, every function at most 30 lines, at most 4 parameters, nesting at most 3 levels; the Stream is split into small modules (run window manager, memory accounting, fold computation, divider rendering, jump handling).

**Touch list.**

- New: `src/ui/stream/` (provider, run window manager, memory budget, fold computation, divider builders) and webview script modules, each under 300 lines
- Message handlers under `src/ui/provider/viewer-message-handler-*.ts` (load run, unload run, jump to run)
- Logs panel: click handler that sends the jump message
- Signals panel: cross-run problem rows from the catalog
- Rail registration and default-view setting in `package.json`, plus `npm run generate:list-commands`
- Strings in `src/l10n/strings-*.ts` (English only), NLS keys in all locale files
- New message types require regenerating the webview incoming and outbound catalogs

**Acceptance.**

- Opening the Stream on a 1000-run project renders the viewport without reading any raw log other than the runs in or near the viewport.
- Scrolling across N large runs keeps loaded content under the memory budget constant; unloaded runs are evicted farthest first and the live run is never evicted.
- Run, version and PR dividers appear in correct chronological order; scrolling across a divider has no jump or gap.
- Fold counts are correct: "same as previous K runs (M lines)" matches the template data, and expanding restores the exact lines.
- Filters, search and level toggles apply across all loaded and placeholder runs; dividers survive every filter.
- Auto-follow at the bottom works with the live run.
- Clicking a run in Logs scrolls the Stream to that run's divider.
- Cross-run issues appear in the Signals panel with first run, latest run and suspect commit or PR; click-through opens the correct raw line.
- Manual check in the Extension Development Host.

**Tests.** Pure `node:test` files for the run window manager (load, unload, eviction order, budget accounting across N large synthetic runs), prefix-sum extension with placeholder correction and scroll anchoring, divider ordering, and fold-count computation. Message handler tests for the new message types; catalog verification scripts; a filter test confirming dividers are never filtered.

---

## Non-goals

- A single merged global log file.
- A cloud or remote index.
- A cross-project suite index (plan 108 owns suite scope).

## Risks

- **Template false merges.** Two distinct messages collapsed into one template. Mitigation: example raw lines per template, one click to open; similarity threshold is conservative; tests include non-merge cases.
- **Index corruption.** Mitigation: per-log shards, append-only JSONL, `schemaVersion`, and a cold rebuild path from shards and from raw logs.
- **Finalize cost on huge files.** Mitigation: reuse the scanner's existing line cap and skip rules; template mining is bounded in memory and time; incremental mining during capture only where cheap.
- **Central metadata whole-file writes.** The existing read-merge-write pattern is slow and contention-prone. Mitigation: the index uses per-log shards and never writes through the central file; Stage 0 reduces its read cost.
- **Stream memory and scroll stability.** Cross-file lazy loading can blow the memory budget or make the scroll position jump. Mitigation: byte-accounted budget, placeholder heights from the index, prefix-sum anchoring, farthest-first eviction (Stage 6).
- **History retention vs privacy.** Templates outlive raw logs. Templates contain normalized text only (numbers, ids replaced); an index purge command removes all of it.

## Open decisions (owner)

None open.

## Wrong paths

- **Merging bytes.** One global log file reintroduces the size problem, breaks crash safety, retention and external tool access.
- **Adding SQLite.** Bundle ceiling, per-platform native packaging, and no query need that JSON shards cannot meet at expected sizes.
- **Recomputing aggregates per call.** The current aggregator and regression hints already do this; it is the problem the index replaces.
