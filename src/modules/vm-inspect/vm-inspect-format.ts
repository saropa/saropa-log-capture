/**
 * Pure shaping of VM Service payloads into the compact records saved beside a log
 * (`<base>.vm-inspect.json`) and the one-line marker written into the log itself.
 *
 * Privacy: request headers, bodies and query VALUES are never kept. They routinely carry
 * auth tokens and personal data, and a saved log is meant to be shared.
 */

export interface FrameworkErrorRecord {
    readonly timestamp: string;
    readonly library?: string;
    readonly exceptionClass?: string;
    readonly summary: string;
    readonly stack?: string;
}

export interface MemoryRecord {
    readonly heapUsageBytes: number;
    readonly heapCapacityBytes: number;
    readonly externalBytes: number;
    readonly topClasses: ReadonlyArray<{ readonly name: string; readonly bytes: number; readonly instances: number }>;
}

export interface HttpRequestRecord {
    readonly method: string;
    /** Scheme, host, path and query KEYS only. */
    readonly uri: string;
    readonly status?: number;
    readonly durationMs?: number;
    readonly error?: string;
}

export interface HttpRecord {
    readonly total: number;
    readonly failed: number;
    readonly requests: readonly HttpRequestRecord[];
}

/** Longest stack kept per error — a sidecar of 500 identical overflow traces helps nobody. */
const MAX_STACK_CHARS = 4000;
const MAX_SUMMARY_CHARS = 600;
const MAX_TOP_CLASSES = 8;
/** Most recent requests kept in the sidecar. */
export const MAX_HTTP_REQUESTS = 200;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Map a `Flutter.Error` extension payload to a record. Never throws on odd shapes. */
export function parseFrameworkError(data: Record<string, unknown>, eventTimestampMs?: number): FrameworkErrorRecord {
    const raw = str(data.renderedErrorText) ?? str(data.description) ?? str(data.summary) ?? str(data.error)
        ?? 'Unknown Flutter framework error';
    const stack = str(data.stack) ?? str(data.stackTrace);
    return {
        timestamp: new Date(eventTimestampMs ?? Date.now()).toISOString(),
        library: str(data.library),
        exceptionClass: str(data.className) ?? str(data.exception),
        summary: raw.length > MAX_SUMMARY_CHARS ? `${raw.slice(0, MAX_SUMMARY_CHARS)}…` : raw,
        stack: stack && stack.length > MAX_STACK_CHARS ? `${stack.slice(0, MAX_STACK_CHARS)}…` : stack,
    };
}

/** First meaningful line of an error description (Flutter wraps banners in `═` rules). */
export function firstErrorLine(summary: string): string {
    const lines = summary.split(/\r?\n/).map((l) => l.trim());
    return lines.find((l) => l !== '' && !/^[═─=]/.test(l)) ?? lines[0] ?? summary;
}

const mb = (bytes: number): string => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

/** Build a memory record from `getMemoryUsage` and an optional `getAllocationProfile` result. */
export function parseMemory(usage: Record<string, unknown>, allocation?: Record<string, unknown>): MemoryRecord {
    const members = Array.isArray(allocation?.members) ? allocation.members as Array<Record<string, unknown>> : [];
    const topClasses = members
        .map((m) => ({
            name: str((m.classRef as Record<string, unknown> | undefined)?.name) ?? '?',
            bytes: num(m.bytesCurrent),
            instances: num(m.instancesCurrent),
        }))
        .filter((c) => c.bytes > 0)
        .sort((a, b) => b.bytes - a.bytes)
        .slice(0, MAX_TOP_CLASSES);
    return {
        heapUsageBytes: num(usage.heapUsage),
        heapCapacityBytes: num(usage.heapCapacity),
        externalBytes: num(usage.externalUsage),
        topClasses,
    };
}

/** One-line memory summary for the log marker. */
export function memorySummary(m: MemoryRecord): string {
    return `heap ${mb(m.heapUsageBytes)} / ${mb(m.heapCapacityBytes)}, external ${mb(m.externalBytes)}`;
}

/** Strip query VALUES and credentials from a URI, keeping scheme, host, path and query keys. */
export function redactUri(uri: string): string {
    try {
        const u = new URL(uri);
        const keys = [...new Set([...u.searchParams.keys()])];
        return `${u.protocol}//${u.host}${u.pathname}${keys.length ? `?${keys.map((k) => `${k}=…`).join('&')}` : ''}`;
    } catch {
        return uri.split('?')[0];
    }
}

/** Build the HTTP record from an `ext.dart.io.getHttpProfile` result. */
export function parseHttpProfile(profile: Record<string, unknown>): HttpRecord {
    const list = Array.isArray(profile.requests) ? profile.requests as Array<Record<string, unknown>> : [];
    const all = list.map((r): HttpRequestRecord => {
        const response = r.response as Record<string, unknown> | undefined;
        const start = num(r.startTime);
        // The profile reports times in microseconds since epoch; durations are shown in ms.
        const end = num(r.endTime) || num(response?.endTime);
        const error = str(r.error) ?? str((response as Record<string, unknown> | undefined)?.error);
        return {
            method: str(r.method) ?? '?',
            uri: redactUri(str(r.uri) ?? ''),
            status: typeof response?.statusCode === 'number' ? response.statusCode : undefined,
            durationMs: start && end && end >= start ? Math.round((end - start) / 1000) : undefined,
            error,
        };
    });
    const failed = all.filter((r) => !!r.error || (r.status !== undefined && r.status >= 400)).length;
    return { total: all.length, failed, requests: all.slice(-MAX_HTTP_REQUESTS) };
}

/** The marker line written into the log for one framework error. */
export function errorMarkerText(rec: FrameworkErrorRecord, memory?: MemoryRecord, httpFailed?: number): string {
    const parts = [`\u{1F50E} Flutter error: ${firstErrorLine(rec.summary)}`];
    if (rec.library) { parts.push(`(${rec.library})`); }
    const extras: string[] = [];
    if (memory) { extras.push(memorySummary(memory)); }
    if (httpFailed) { extras.push(`${httpFailed} failed web request${httpFailed === 1 ? '' : 's'}`); }
    return extras.length ? `${parts.join(' ')} — ${extras.join(', ')}` : parts.join(' ');
}
