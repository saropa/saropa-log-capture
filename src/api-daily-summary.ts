/**
 * Suite daily-summary aggregation
 * (plan: plans/history/2026.07/2026.07.16/PLAN_suite_daily_summary_api.md).
 *
 * Backs {@link SaropaLogCaptureApi.getDailySummary}. A thin read-only projection of
 * one calendar day of the reports store — sessions, severity totals, and cross-session
 * signals — for a sibling suite tool's consolidated daily report. Built lazily from
 * disk (never at activation) and cached per date by DailySummaryCache until a reports folder changes. Everything reads from persisted
 * metadata (`.session-metadata.json`) plus, only when a file's severity cache is
 * missing, the log body itself; it never needs the active session or a loaded viewer.
 */

import * as vscode from 'vscode';
import { getLogDirectoryUri } from './modules/config/config';
import {
    listMetaFiles,
    loadMetasForPaths,
    parseSessionDate,
    type LoadedMeta,
} from './modules/session/metadata-loader';
import { buildSignalsFromMetas } from './modules/misc/cross-session-aggregator';
import type { SaropaDailySummary } from './api-types';
import { sumSeverities, buildHeadline, buildTrouble } from './api-daily-summary-build';

/** Local-time epoch-ms half-open window `[start, end)` for one calendar day. */
interface DayBounds {
    readonly start: number;
    readonly end: number;
}

/**
 * Parse `YYYY-MM-DD` to a local-day window. Local (not UTC) to match
 * `parseSessionDate`, which reads the filename stamp with the local `Date`
 * constructor. `end` is next-day local midnight so month/DST boundaries normalize.
 */
function dayBounds(date: string): DayBounds | undefined {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (!m) { return undefined; }
    const start = new Date(+m[1], +m[2] - 1, +m[3]).getTime();
    if (Number.isNaN(start)) { return undefined; }
    const end = new Date(+m[1], +m[2] - 1, +m[3] + 1).getTime();
    return { start, end };
}

/** Load non-trashed session metadata whose filename timestamp falls within the day. */
async function dayMetas(logDir: vscode.Uri, bounds: DayBounds): Promise<readonly LoadedMeta[]> {
    const all = await listMetaFiles(logDir);
    // Filter by the filename stamp (works regardless of day-subfolder nesting;
    // parseSessionDate strips any path prefix). Unparseable names return 0 and drop out.
    const dayFiles = all.filter((f) => {
        const t = parseSessionDate(f);
        return t >= bounds.start && t < bounds.end;
    });
    const metas = await loadMetasForPaths(logDir, dayFiles);
    return metas.filter((m) => !m.meta.trashed);
}

/**
 * Count logical Sessions, not files: files sharing a `groupId` are one Session
 * (split parts, controller+peripheral). Ungrouped files each count once.
 */
function countLogicalSessions(metas: readonly LoadedMeta[]): number {
    const groups = new Set<string>();
    let ungrouped = 0;
    for (const { meta } of metas) {
        if (meta.groupId) { groups.add(meta.groupId); }
        else { ungrouped++; }
    }
    return groups.size + ungrouped;
}

/**
 * Distinct reports folders across every workspace folder. Deduped by path because an absolute
 * `saropaCapture.logDirectory` makes all folders share one directory, which would otherwise be
 * counted once per folder.
 */
function reportDirs(): vscode.Uri[] {
    const seen = new Map<string, vscode.Uri>();
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
        const dir = getLogDirectoryUri(folder);
        seen.set(dir.fsPath, dir);
    }
    return [...seen.values()];
}

/** One reports folder's share of a day: its metas plus their severity totals. */
interface DirDay {
    readonly metas: readonly LoadedMeta[];
    readonly errors: number;
    readonly warnings: number;
}

/** Load and total one reports folder for the day (severity totals need the folder for scans). */
async function loadDirDay(logDir: vscode.Uri, bounds: DayBounds): Promise<DirDay> {
    const metas = await dayMetas(logDir, bounds);
    if (metas.length === 0) { return { metas, errors: 0, warnings: 0 }; }
    const totals = await sumSeverities(logDir, metas);
    return { metas, errors: totals.errors, warnings: totals.warnings };
}

/**
 * Aggregate one calendar day into a suite summary, or `undefined` if the day has no logs.
 * Covers every workspace folder (it used to read only the first one, so a multi-root
 * workspace's other projects were missing from the sibling tool's daily report).
 */
export async function getDailySummary(date: string): Promise<SaropaDailySummary | undefined> {
    const bounds = dayBounds(date);
    if (!bounds) { return undefined; }
    const days = await Promise.all(reportDirs().map((dir) => loadDirDay(dir, bounds)));
    const metas = days.flatMap((d) => d.metas);
    if (metas.length === 0) { return undefined; }

    // allSignals unifies error/warning/perf/SQL fingerprints and count-only signal
    // types (network, memory, …) from metadata alone — no log re-read needed.
    const signals = buildSignalsFromMetas(metas).allSignals;
    const totals = {
        errors: days.reduce((n, d) => n + d.errors, 0),
        warnings: days.reduce((n, d) => n + d.warnings, 0),
    };
    const sessions = countLogicalSessions(metas);

    return {
        tool: 'saropa-capture',
        date,
        headline: buildHeadline(sessions, totals, signals[0]),
        counts: { sessions, errors: totals.errors, warnings: totals.warnings, signals: signals.length },
        trouble: buildTrouble(signals),
        // No-arg focus command — the honest "Open in Saropa Capture" entry point.
        openCommand: 'saropaCapture.logViewer.focus',
    };
}

/**
 * Per-date cache in front of {@link getDailySummary}.
 *
 * A sibling's daily report may ask for the same day many times (re-render, several sections), and
 * each uncached call re-lists and re-reads the whole reports folder. Results are kept per date and
 * dropped on ANY change under a reports folder (new session, metadata write, delete), on
 * workspace-folder changes, and on settings changes (the reports folder may have moved). The
 * in-flight promise is cached too, so concurrent callers share one disk scan. Malformed dates
 * are answered without touching the cache.
 */
export class DailySummaryCache {
    private readonly byDate = new Map<string, Promise<SaropaDailySummary | undefined>>();
    private watchers: vscode.Disposable[] = [];
    private readonly listeners: vscode.Disposable[] = [];
    private watching = false;

    /** Cached (or freshly built) summary for `date`. */
    get(date: string): Promise<SaropaDailySummary | undefined> {
        if (!dayBounds(date)) { return Promise.resolve(undefined); }
        this.ensureWatching();
        const cached = this.byDate.get(date);
        if (cached) { return cached; }
        const built = getDailySummary(date);
        this.byDate.set(date, built);
        // A failed build must not be served forever: forget it so the next call retries.
        built.catch(() => { if (this.byDate.get(date) === built) { this.byDate.delete(date); } });
        return built;
    }

    /** Release watchers and listeners. */
    dispose(): void {
        this.disposeWatchers();
        for (const l of this.listeners.splice(0)) { l.dispose(); }
        this.byDate.clear();
    }

    /** Start watching lazily, on first use — never at activation. */
    private ensureWatching(): void {
        if (this.watching) { return; }
        this.watching = true;
        this.rebuildWatchers();
        this.listeners.push(
            vscode.workspace.onDidChangeWorkspaceFolders(() => this.rebuildWatchers()),
            vscode.workspace.onDidChangeConfiguration((e) => {
                if (e.affectsConfiguration('saropaCapture')) { this.rebuildWatchers(); }
            }),
        );
    }

    /** One recursive watcher per reports folder; every event just invalidates. */
    private rebuildWatchers(): void {
        this.disposeWatchers();
        this.byDate.clear();
        for (const dir of reportDirs()) {
            const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(dir, '**/*'));
            const invalidate = (): void => this.byDate.clear();
            this.watchers.push(w, w.onDidCreate(invalidate), w.onDidChange(invalidate), w.onDidDelete(invalidate));
        }
    }

    private disposeWatchers(): void {
        for (const w of this.watchers.splice(0)) { w.dispose(); }
    }
}
