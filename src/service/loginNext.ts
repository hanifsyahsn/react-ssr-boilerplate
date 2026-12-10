// Where a sign-in goes afterwards. Whoever sends a visitor to the login page because they aren't signed in (the
// server's protected-page redirect, the browser's PrivateRoute, the resume route after a session ended) passes the
// page they asked for as `?next=`; the login page goes back there once signed in. Shared by server and browser.

export const LOGIN_PATH = "/auth/login";

/**
 * A path on this site only (no other host, scheme, `//host` or `/\host`), never an /api path (which would loop or
 * hit the backend). Anything else → "/". Used by the resume route (AD-25) and, through `afterLoginPath`, by login.
 */
export function safeNext(value: unknown): string {
    if (typeof value !== "string" || !value.startsWith("/")) return "/";
    const base = "http://same.origin";
    let url: URL;
    try {
        url = new URL(value, base);
    } catch {
        return "/";
    }
    if (url.origin !== base) return "/";
    // Dot-segment normalization (`/.//evil.example`, `/..//evil.example`) can yield a
    // leading "//" pathname while keeping `base` as origin, which browsers treat as a host.
    if (url.pathname.startsWith("//")) return "/";
    const lowerPath = url.pathname.toLowerCase();
    if (lowerPath === "/api" || lowerPath.startsWith("/api/")) return "/";
    return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * Pages reached by an emailed one-time link (`noStore` routes in src/routes.ts). Their `?token=` must never travel
 * as `next`: the login URL keeps its query in the address bar and history, and isn't `no-store` (review R1, 1.0.7).
 * A test checks every `noStore` route is listed here.
 */
export const ONE_TIME_LINK_PAGES = ["/reset-password", "/verify-email"];

/** Pages login never goes back to: the /auth pages (login itself, register...) and the one-time link pages. */
function isNeverAfterLogin(path: string): boolean {
    let pathname: string;
    try {
        // Compare the decoded path, as the router matches it (`/%61uth/login` is the login page).
        pathname = decodeURIComponent(path.split(/[?#]/)[0]).toLowerCase();
    } catch {
        return true;
    }
    return ["/auth", ...ONE_TIME_LINK_PAGES].some((page) => pathname === page || pathname.startsWith(`${page}/`));
}

/** Where login goes once signed in: a safe `next`, but never an /auth page or a one-time link page. */
export function afterLoginPath(next: unknown): string {
    const path = safeNext(next);
    return isNeverAfterLogin(path) ? "/" : path;
}

/**
 * The login page's URL for a visitor sent there from `page`: `/auth/login?next=<page>`, plus `reason` (a
 * `LOGIN_REASON_NOTICES` code) when given. A page login would not go back to ("/", unsafe, an /auth or one-time link page) is left out.
 */
export function loginUrl(page: string, reason?: string): string {
    const params = new URLSearchParams();
    if (reason) params.set("reason", reason);
    const back = afterLoginPath(page);
    if (back !== "/") params.set("next", back);
    const query = params.toString();
    return query ? `${LOGIN_PATH}?${query}` : LOGIN_PATH;
}
