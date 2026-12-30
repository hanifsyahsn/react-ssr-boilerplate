import { match } from "path-to-regexp";

// AD-17: what the /api proxy forwards to the backend. Anything not listed here
// is answered 404 by this server and never reaches the backend, so a browser
// can only call what the FE itself calls. Add an entry in the same change as
// the page / service that calls it (with a test that it is forwarded).

export type ApiMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ApiRoute {
    method: ApiMethod;
    /**
     * The full path as the browser sends it (the backend's routes start with /api),
     * path-to-regexp syntax: `/api/notes/:id`. Matched exactly: case-sensitive, no
     * trailing slash, query string ignored. The first entry that fits counts: `/api/notes/export` before
     * `/api/notes/:id`.
     */
    path: string;
    /**
     * For an endpoint the backend itself gives longer than `BACKEND_TIMEOUT_MS` to start its answer (a PDF, a report):
     * a little more than the backend's own limit, so the visitor gets its message. The browser gives up after
     * `API_TIMEOUT_MS`: the service function that calls it needs a `timeout` longer than this one.
     */
    timeoutMs?: number;
}

/** The backend endpoints the FE calls today (src/service/authApi.ts, pushApi.ts). */
export const API_ALLOWLIST: readonly ApiRoute[] = [
    { method: "GET", path: "/api/me" },
    { method: "POST", path: "/api/auth/login" },
    { method: "POST", path: "/api/auth/login-otp-verifications" },
    { method: "POST", path: "/api/auth/login-otp-resends" },
    { method: "POST", path: "/api/auth/refresh" },
    { method: "POST", path: "/api/auth/logout" },
    { method: "POST", path: "/api/auth/password-reset-requests" },
    { method: "POST", path: "/api/auth/password-resets" },
    { method: "POST", path: "/api/auth/register" },
    { method: "POST", path: "/api/auth/email-verifications" },
    { method: "POST", path: "/api/auth/password-changes" },
    { method: "GET", path: "/api/me/sessions" },
    { method: "DELETE", path: "/api/me/sessions/:id" },
    { method: "GET", path: "/api/app-config" },
    { method: "POST", path: "/api/me/push-subscriptions" },
    { method: "DELETE", path: "/api/me/push-subscriptions/:id" },
];

// An encoded slash or backslash inside a segment (`/api/notes/1%2Fadmin`) may be
// split by the backend's router into more segments than the list allowed.
const ENCODED_SEPARATOR = /%2f|%5c|\\/i;

/**
 * A `.` or `..` segment, raw or percent-encoded (`/api/notes/%2e%2e`), would fill a
 * `:param` while the backend resolves it to another route. An undecodable path counts
 * too. Checked here as well as in app.tsx's `isApiPath`, so the list is safe on its own.
 */
function hasDotSegment(rawPath: string): boolean {
    let decoded: string;
    try {
        decoded = decodeURIComponent(rawPath);
    } catch {
        return true;
    }
    return decoded.split("/").some((segment) => segment === "." || segment === "..");
}

/**
 * Finds the entry a request belongs to, by its own pattern. Matches the raw path, the same bytes the
 * proxy sends, so no decoding here can make it differ from what the backend sees;
 * an encoded variant of a listed path (`/api/%6De`) is simply not listed.
 * HEAD is allowed wherever GET is (it is a GET without the body).
 */
function entryFinder(routes: readonly ApiRoute[]): (method: string, rawPath: string) => ApiRoute | undefined {
    const matchers = routes.map((route) => ({
        ...route,
        matches: match(route.path, { decode: false, sensitive: true, trailing: false }),
    }));
    return (method, rawPath) => {
        if (ENCODED_SEPARATOR.test(rawPath) || hasDotSegment(rawPath)) return undefined;
        const asMethod = method === "HEAD" ? "GET" : method;
        return matchers.find((m) => m.method === asMethod && m.matches(rawPath) !== false);
    };
}

/** Builds the check the proxy uses. */
export function apiAllowlist(routes: readonly ApiRoute[]): (method: string, rawPath: string) => boolean {
    const entryOf = entryFinder(routes);
    return (method, rawPath) => entryOf(method, rawPath) !== undefined;
}

export const isAllowedApiRequest = apiAllowlist(API_ALLOWLIST);

const listedEntry = entryFinder(API_ALLOWLIST);

/** The pattern of the endpoint a request is for (`/api/me/sessions/:id`), for the metrics. */
export const apiRouteOf = (method: string, rawPath: string) => listedEntry(method, rawPath)?.path;

/** Builds the lookup of an endpoint's own limit; undefined for one that has none. */
export function apiTimeouts(routes: readonly ApiRoute[]): (method: string, rawPath: string) => number | undefined {
    const entryOf = entryFinder(routes);
    return (method, rawPath) => entryOf(method, rawPath)?.timeoutMs;
}

export const apiTimeoutOf = apiTimeouts(API_ALLOWLIST);

/** The answer to an /api request that is not forwarded: JSON:API, like the backend's own errors. */
export const NOT_FORWARDED_BODY = JSON.stringify({
    errors: [{ status: "404", code: "not_found", title: "Not Found", detail: "This API endpoint does not exist." }],
});
