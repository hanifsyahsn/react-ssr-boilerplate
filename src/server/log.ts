// What the server logs while it runs. In production one JSON object per line in the Go backend's shape (`time`,
// `level`, `msg`, `request_id`, then the event's own fields), so one tool reads both logs and one request id finds a
// request in both. In development plain text, with an error's stack on lines of its own.

type Level = "INFO" | "WARN" | "ERROR";
type Fields = Record<string, unknown>;

let json = false;

/** Called once at start-up by a production server (server.tsx). */
export function logAsJson(on: boolean): void {
    json = on;
}

/** An error as log fields. `cause` is where a failed `fetch` says why ("fetch failed" alone says nothing). */
function errorFields(err: unknown): Fields {
    if (!(err instanceof Error)) return { err: String(err) };
    const { cause } = err as Error & { cause?: unknown }; // newer than tsconfig's `lib`, which is set for browsers
    return { err: String(err), cause: cause instanceof Error ? String(cause) : undefined, stack: err.stack };
}

/** Never put a query string, a cookie or a user's own data in `msg` or `fields`: logs are kept and read by others. */
export function log(level: Level, msg: string, { request_id, ...fields }: Fields = {}, err?: unknown): void {
    const write = { INFO: console.info, WARN: console.warn, ERROR: console.error }[level];
    if (json) {
        const failure = err === undefined ? {} : errorFields(err);
        write(JSON.stringify({ time: new Date().toISOString(), level, msg, request_id, ...fields, ...failure }));
        return;
    }
    const text = Object.keys(fields).length > 0 ? `${msg} ${JSON.stringify(fields)}` : msg;
    if (err === undefined) write(text);
    else write(text, err);
}

/** For a failing backend: enough to see it, not one line for every visitor. */
export const MAX_FAILURES_LOGGED_PER_MINUTE = 60;

/**
 * At most `max` lines a minute for something anyone on the internet can trigger: a flood must not push the real logs
 * out of the rotation. Returns whether the next line may be written; `onLimit` runs once a minute, at the first refusal.
 */
export function perMinute(max: number, onLimit: () => void): () => boolean {
    let windowStart = 0;
    let count = 0;
    return () => {
        const now = Date.now();
        if (now - windowStart >= 60_000) {
            windowStart = now;
            count = 0;
        }
        count += 1;
        if (count === max + 1) onLimit();
        return count <= max;
    };
}
