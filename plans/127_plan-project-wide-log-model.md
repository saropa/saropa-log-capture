# Plan 127 — Project-Wide Log Model

## Status: Not started (all stages below are Not started)

Created: 2026-12-10

<!-- cspell:disable -->

## Thesis

**Unify the model, not the bytes.**

Raw per-log `.log` files stay exactly as they are: immutable, append-only shards. They are crash-safe, retention-friendly, and readable by external tools. A small, persisted, project-wide **index** sits above them. Analysis runs on the index. Raw lines are loaded only on drill-down.

Merging everything into one global log file is explicitly rejected (see Non-goals and Wrong paths). **Correction: a log file is a storage shard, not a unit of meaning.** One debug session can contain lines from several data sources (Debug Console, terminal, logcat, browser, other integration sources), and grouped sessions (controller and peripheral roles, shared `groupId`) overlap in time. A file therefore says nothing about where one run, source or session starts or ends. Files stay as immutable, append-only storage for crash safety, retention and external tools; they are invisible in the viewer. The model removes the myopia by merging every line from every source and every file into one time-ordered Stream, with dividers only for events (launch, hot restart, hot reload, exit, CHANGELOG version, PR merged) (Stage 6).

## Problem

Projects produce huge numbers of logs, especially during builds. Individual files are massive and highly repetitive (the same lines, thousands of times, differing only in numbers, ids and timestamps).

The viewer and the diagnosis tools treat one log file as the whole world. That causes developer myopia: the developer reads one file at a time and never sees that the same problem has been in the last forty runs, or that a line first appeared three commits ago. A file is only a storage shard: one debug session can span several sources and overlap other sessions in time, so no file boundary matches a real boundary in what happened.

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
4. Always write per-line timestamps at capture; the timestamp setting becomes display-only (DECIDED, owner). New captures always record a timestamp on every line, so cross-file interleave in Stage 6 has data to work with regardless of the setting. Older logs without timestamps keep the header-start-time fallback.

**Touch list.**

- `src/modules/session/session-metadata.ts` (fields), `session-metadata-io.ts` (write path)
- The git integration adapter that builds the header (`src/modules/integrations/` git provider)
- `src/modules/analysis/error-fingerprint-pure.ts` or `src/modules/misc/line-normalize.ts` (rename) plus all importers
- `src/modules/misc/metadata-loader.ts`
- `src/modules/capture/log-session-helpers.ts` (item 4: always prefix written lines with a timestamp; the setting only controls viewer display)

**Acceptance.**

- A finalized log's metadata contains branch, dirty flag and full sha; older logs without them load without error.
- Exactly one exported `normalizeLine` per name across `src/`; `npm run check-types` clean.
- Loading N logs reads the central metadata file once (assert with a read counter).
- A capture with the timestamp setting off still writes a timestamp on every line of the file; the viewer hides the timestamps.

**Tests.** Metadata round-trip with and without the new fields; loader read-count test; existing fingerprint tests pass unchanged after the rename; capture test with the timestamp setting off asserting every written line carries a timestamp.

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
- Scrub summaries (feeds the Stage 6 minimap and scrollbar): each shard also stores its exact total line count and a list of fixed-size time-bucket summaries. Each bucket holds line count, per-severity counts and per-source counts. Bucket size is an internal constant (single source of truth, shared with its test). Summaries are written at finalize and appended incrementally for the live session, so the index answers "how many lines, how many errors, from what source, in this time slice" without opening any raw log. Size is small and bounded: buckets per shard are capped by the shard time span divided by the constant, and the counts degrade by merging adjacent buckets (never dropping counts), consistent with the catalog budget rule.
- Scrub markers: the shard also stores event positions (launch, hot restart, hot reload, exit, CHANGELOG version, PR merged, first error and first warning offsets per bucket) as bucket and line offsets, so index-driven jump navigation (Stage 6) resolves targets without loading lines.

**Touch list (new, each under 300 lines).**

- `src/modules/index/project/project-index-types.ts`
- `src/modules/index/project/project-index-shard.ts`
- `src/modules/index/project/project-index-catalog.ts`
- `src/modules/index/project/project-index-merge.ts`
- `src/modules/index/project/project-index-rebuild.ts`
- `src/modules/index/project/project-index-reader.ts`
- `src/modules/index/project/project-index-buckets.ts` (time-bucket summaries and event offsets)
- Edits: the three consumers above, finalize hook, trash cleanup

**Acceptance.**

- After finalize, the shard and catalog contain the log's templates; a second call to any consumer performs zero raw-file reads.
- Deleting the catalog triggers a cold rebuild from shards, and rebuilding from raw logs reproduces equivalent shards (cold path).
- Hard-deleting a raw log keeps its templates in the catalog and marks the shard `rawDeleted`.
- Corrupt shard or catalog does not throw into the activation path; it logs to the output channel and rebuilds.
- Consumers return the same F7/F8 results as before on the existing fixtures.
- Each shard carries its exact line count and bucket summaries; summing bucket counts equals the shard line count and per-severity totals equal a raw-log scan; the live session's summaries advance incrementally without a full rewrite.

**Tests.** Merge idempotence (merging the same shard twice is a no-op), schema-version rebuild, corruption recovery, hard-delete survival, consumer parity with existing aggregator and detector tests, bucket-summary correctness against a raw scan, incremental append for the live session, and bucket merging preserving totals.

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

**Goal.** A new default view, **Stream**, shows every line of the project from every source and every file as one uninterrupted column in timestamp order, oldest at the top and the live session at the bottom, like terminal scrollback. Diagnosis no longer stops at a file. Stream is a single column: no list plus detail layout, no range selection, no pattern table, no tab strip, no kind dropdown as primary UI.

**Files are storage only.** The Stream is NOT split by file. Files, parts (`_002.log`) and sessions are invisible in the Stream: no per-file dividers, no per-file headers. A file is a storage shard; one debug session can span multiple sources and overlap other (grouped) sessions in time.

**Placement.** Stream is the TOP item of the left icon rail, above Logs, and is shown by default. Logs stays as the file list for finding and managing logs.

**Stream behavior.**

- Merge: all lines from all sources and all files are merged in timestamp order (k-way merge across the lazily loaded shards). Two overlapping sessions, or several sources inside one session, interleave line by line.
- Source tag: every line carries a source tag (small label and color) taken from the `{source,text}` lines written by `src/modules/session/unified-session-log-writer.ts` (Debug Console, terminal, logcat, browser, other integration sources). Source is a filter through the existing viewer filter pattern (see Filter pattern compliance).
- Event dividers: dividers mark EVENTS only: launch, hot restart, hot reload, exit (reuse and persist the detection in `src/modules/session/run-boundaries.ts`), CHANGELOG version, and PR merged (Stage 4 commit order and Stage 5 PR data; when absent, those dividers are simply not drawn). Dividers show time, and commit and version where known. Scrolling crosses them seamlessly.
- Repetition folds: content that repeats earlier content (launch boilerplate, build output) folds to one line such as "same as previous 12 times (340 lines)"; click expands it. Only what differs stays open. Folding is keyed on per-source template sequences (Stage 1 templates, Stage 2 catalog), not per file.
- Existing filters, search and level toggles apply across the whole stream, through the single composable filter pattern.
- The live session is the end of the stream. Auto-follow at the bottom works like today's tail.
- Clicking a log in Logs jumps the Stream to that log's first line in time (not to a file divider).
- Timestamps: cross-file interleaving requires per-line timestamps. Lines without timestamps fall back to the log header start time plus line order and stay together as one contiguous block (they are never interleaved line by line with other files).
- Issues (cross-run problem recognition: the same error across runs is one problem, with first run, latest run and suspect commit or PR) surface in the existing Signals panel, not as a new tab in Stream. Signals stay passive and hidden by default until the feature proves its value.
- Prefer command palette and settings over new widgets.

**Main engineering risk: lazy cross-file loading and merge.** Rendering the whole project at once is impossible, so the Stream must hold only a time window of shards in memory while still presenting one merged, time-ordered column.

- Shards load lazily: a shard overlapping the viewport's time window loads; shards outside it stay as placeholders. Each shard's time span comes from the index.
- The loaded shards are merged by a k-way merge on line timestamp, so overlapping sessions and multiple sources interleave correctly.
- Loaded content is bounded by a memory budget: an internal constant (single source of truth, shared with its test), self-accounted in bytes like the Stage 1 miner and Stage 2 catalog, not read from `process.memoryUsage()`. Never load all files at once.
- Unloaded time ranges keep a placeholder with a known height, taken from the index (line count and fold state), so the scroll extent is stable.
- Existing virtual scrolling and prefix-sum heights extend across shards: one prefix-sum array over the merged timeline, with placeholder heights corrected when a shard loads. Scroll position is anchored to the line in view when a shard loads or unloads, so the view never jumps.
- Jump from Logs loads the shards overlapping the target log's first line time and its neighbors first, then scrolls.
- Eviction order: farthest in time from the viewport first; the live session's shards are never evicted, and neither are the shards being jumped to.

**Filter pattern compliance.** Follows `.claude/rules/global.md`: store classification on the line item in `addToData()` (including the source tag, for example `item.source`); set filter flags (for example `item.sourceFiltered`, `item.foldedAsRepeat`); `calcItemHeight()` is the single source of truth for visibility; call `recalcHeights()` then `renderViewport(true)`; set initial height correctly at birth; never manipulate heights directly. Event dividers (launch, restart, reload, exit, version, PR) are markers and are never filtered or folded away. Folded repetition lines are not markers and respect the flags.

**Code limits.** Every new file at most 300 lines of code, every function at most 30 lines, at most 4 parameters, nesting at most 3 levels; the Stream is split into small modules (shard window manager, k-way merge, memory accounting, fold computation, divider rendering, jump handling, source tagging).

**Touch list.**

- New: `src/ui/stream/` (provider, shard window manager, k-way merge, memory budget, fold computation, divider builders) and webview script modules, each under 300 lines
- `src/modules/session/run-boundaries.ts` (reuse; persist events per Stage 3)
- Message handlers under `src/ui/provider/viewer-message-handler-*.ts` (load shard, unload shard, jump to log time)
- Logs panel: click handler that sends the jump message
- Signals panel: cross-run problem rows from the catalog
- Rail registration and default-view setting in `package.json`, plus `npm run generate:list-commands`
- Strings in `src/l10n/strings-*.ts` (English only), NLS keys in all locale files
- New message types require regenerating the webview incoming and outbound catalogs

**Acceptance.**

- Opening the Stream on a project with 1000 logs renders the viewport without reading any raw log other than the shards overlapping or near the viewport's time window.
- Interleave order: two overlapping sessions (grouped, controller and peripheral) and multiple sources inside one session appear in correct timestamp order, with no per-file dividers or headers anywhere.
- Source filter: every line shows its source tag; turning a source off hides exactly its lines, and event dividers survive.
- Untimestamped fallback: lines without timestamps sit at the log header start time in line order, as one contiguous block, never interleaved line by line with other files.
- Memory under budget: scrolling across N large shards keeps loaded content under the memory budget constant; shards are evicted farthest in time first and the live session's shards are never evicted.
- Event dividers (launch, hot restart, hot reload, exit, CHANGELOG version, PR merged) appear in correct chronological order; scrolling across one has no jump or gap.
- Fold counts are correct: "same as previous K times (M lines)" matches the per-source template data, and expanding restores the exact lines.
- Filters, search and level toggles apply across all loaded and placeholder time ranges; dividers survive every filter.
- Auto-follow at the bottom works with the live session.
- Clicking a log in Logs scrolls the Stream to that log's first line in time.
- Cross-log issues appear in the Signals panel with first seen, latest seen and suspect commit or PR; click-through opens the correct raw line.
- Manual check in the Extension Development Host.

**Tests.** Pure `node:test` files for the shard window manager (load, unload, eviction order, budget accounting across N large synthetic shards), the k-way merge (two overlapping sessions, multiple sources, ties, untimestamped fallback block), prefix-sum extension with placeholder correction and scroll anchoring, event divider ordering, and per-source fold-count computation. Message handler tests for the new message types; catalog verification scripts; a filter test confirming source filtering works through `calcItemHeight()` and that dividers are never filtered.

### Scrubbing and minimap

**Today (verified in code, for reference).** The minimap is a canvas painted by `paintMinimap()` (`src/ui/viewer/viewer-scrollbar-minimap-paint.ts:101`) strictly from the in-memory loaded line items `allLines` (iterated at `viewer-scrollbar-minimap-paint.ts:169`; early return when `allLines.length === 0` at `:111`). Y positions come from `prefixSums` and `totalHeight` (`:114-117`, `:174`), severity comes from `it.level` (`:185`), one deterministic color per pixel row, sampled by `step` above `MM_SAMPLE_THRESHOLD = 50000` lines (`:99`, `:125`). Optional overlays also read loaded items: SQL density bands via `isLikelySqlLine` / `isLikelySlowSqlLine` on stripped line HTML and `sourceTag` (`:177-184`, `src/ui/viewer/viewer-scrollbar-minimap-sql.ts:20-30`), proportional bar width from line text length (`viewer-scrollbar-minimap-state.ts:152`), markdown heading ticks (`paint.ts:245-255`), and search markers from `matchIndices` (`paint.ts:277-289`). Click and drag map the pointer to `logContent.scrollTop = frac * totalHeight` (`src/ui/viewer/viewer-scrollbar-minimap-injected.ts:61-68`) and re-render the viewport on every move during drag (`:68`). Nothing in the minimap reads from the extension host or any index; with unloaded shards it would paint nothing for them.

**Design.**

1. **Minimap is the primary scrub control for the whole Stream.** In the Stream it paints from the project index, not from loaded lines, because most lines are not loaded. Loaded-line painting remains the source for file view (Logs) unchanged.
2. **Index-driven paint.** The extension host sends the webview a compact scrub model (per bucket: time, line count, per-severity counts, per-source counts; plus event markers). The minimap reduces it per pixel row with the same priority rule as today (error over warning over performance and so on). Severity density per pixel comes from bucket counts; a pixel containing any error paints error. Sampling by `MM_SAMPLE_THRESHOLD` is not needed on this path because the model is already bucketed.
3. **Exact scroll extent before any load.** Total scroll height and position mapping come from the sum of shard line counts times row height, adjusted by fold state using the index fold counts (Stage 6 folds). Placeholder heights equal index-derived heights, so the scrollbar total equals the index-derived total before any shard loads and the thumb does not jump when a shard loads (loaded shard heights replace placeholder heights through the prefix-sum correction and scroll anchoring already specified above). Filters change visible height through `calcItemHeight()` for loaded rows; for unloaded ranges, placeholder height uses index counts filtered by the active level and source flags (the index carries per-severity and per-source counts, so this needs no load).
4. **Drag behavior.** During a drag the viewport shows placeholder rows plus a position readout computed from the summaries: time, version (from the Stage 4 overlay), and error and warning counts at the pointer position. Real lines load only when the drag pauses (debounced settle; delay is an internal constant). Fast drags never trigger shard loads. When the target moves far from an in-flight load, that load is cancelled (cancellation token on the load message; the shard window manager drops the result and does not count it against the budget). This replaces today's per-move `renderViewport(false)` for the Stream (`viewer-scrollbar-minimap-injected.ts:68`) with placeholder render while dragging.
5. **Marks from the index.** Severity density plus ticks for launches and hot restarts, CHANGELOG versions and merged PRs, all from the index event offsets. Ticks use the existing design-system color tokens (no raw hex where a token exists).
6. **Index-driven jump navigation.** Next and previous error, run (launch or hot restart), version and PR are resolved from the index without loading lines: the host returns the target shard and line offset, then the target shard loads (and neighbors per the jump rule above) and the view scrolls with anchoring. Exposed as commands and keyboard shortcuts, not new widgets.
7. **Existing minimap features that depend on loaded line data.** Per the code above:
   - Severity ticks: work for loaded ranges from `it.level`; for unloaded ranges they come from index bucket counts (no degradation in level coverage, coarser in position to bucket resolution).
   - SQL density bands (heuristics on line HTML or `sourceTag`): keep working for loaded ranges only. For unloaded ranges they degrade: the index carries per-source counts, so a database source count per bucket can drive the band, but the keyword and slow-SQL text heuristics cannot run without line text. Slow-SQL shading is shown for loaded ranges only unless the index adds a slow-SQL count per bucket (not planned; deliberate non-goal for this stage).
   - Proportional bar width (depends on line text length): not available for unloaded ranges; those paint at full width.
   - Search markers (`matchIndices`): apply to loaded lines only until cross-shard search exists; search across unloaded ranges is out of scope for this stage and the minimap shows no search ticks there.
   - Markdown heading ticks: file-view only, unchanged.
   - Hidden-info "presence" strokes: use bucket counts for unloaded ranges.

**Code structure.** New webview modules, each at most 300 lines of code and functions at most 30 lines: scrub model receiver and bucket-to-pixel reduction, index-driven paint, drag controller (placeholder render, settle debounce, load cancel), jump navigation, and host-side scrub-model provider that reads the Stage 2 reader. The existing minimap files stay the loaded-line path and are extended rather than rewritten (paint file is already at 292 lines, so new paint logic goes in a new module). Follows the viewer filter pattern in `.claude/rules/global.md`: classification stored at birth in `addToData()`, `calcItemHeight()` stays the single source of truth for visibility, `recalcHeights()` then `renderViewport(true)`, markers never filtered. The scrub model must not manipulate line heights directly.

**New message types.** Host to webview: scrub model (full and incremental for the live session), jump target. Webview to host: scrub position settle, jump request, load cancel. Regenerate both webview message catalogs.

**Acceptance (scrubbing).**

- Scrollbar total height equals the index-derived total before any shard loads, and does not change by more than the placeholder-to-loaded correction when shards load (thumb does not jump).
- A drag across N large shards triggers zero shard loads until the settle delay elapses; after settle, only the shards for the final position (and neighbors) load.
- The minimap paints with zero raw lines loaded (index only).
- Jump to next error across unloaded shards lands on the correct line (same line as a full-load scan finds), and likewise for previous error, run, version and PR.
- Memory stays under the budget constant during repeated scrubbing (drag back and forth across all shards many times; loaded bytes never exceed the budget; cancelled loads are not counted).
- In-flight loads are cancelled when the target moves far, and a cancelled load never replaces the viewport content.
- Loaded-range overlays (severity, SQL density) still match today's output for a fully loaded file.

**Tests (scrubbing).** Pure `node:test`: bucket-to-pixel reduction priority and totals, index-derived total height versus summed shard counts including fold and filter adjustments, drag controller (no load before settle, cancel on far move, settle triggers exactly one load set), jump resolution across unloaded shards against a synthetic multi-shard fixture, memory accounting under repeated scrub sequences. Message handler tests for the new message types; regenerate and verify both catalogs.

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
- **Stream memory and scroll stability.** Lazy loading and merging across shards can blow the memory budget or make the scroll position jump. Mitigation: byte-accounted budget, placeholder heights from the index, prefix-sum anchoring, farthest-in-time-first eviction, live session never evicted (Stage 6).
- **Cross-file interleaving needs per-line timestamps.** Timestamps were config-gated (`src/modules/capture/log-session-helpers.ts`), so logs captured without them could not be interleaved line by line. Mitigated for new captures by the owner decision: per-line timestamps are always written and the setting only controls display (Stage 0, item 4). Logs captured before that change keep the fallback: lines without timestamps sit at the header start time plus line order as one contiguous block.
- **History retention vs privacy.** Templates outlive raw logs. Templates contain normalized text only (numbers, ids replaced); an index purge command removes all of it.

## Open decisions (owner)

None open.

## Wrong paths

- **Merging bytes.** One global log file reintroduces the size problem, breaks crash safety, retention and external tool access.
- **Adding SQLite.** Bundle ceiling, per-platform native packaging, and no query need that JSON shards cannot meet at expected sizes.
- **Recomputing aggregates per call.** The current aggregator and regression hints already do this; it is the problem the index replaces.
