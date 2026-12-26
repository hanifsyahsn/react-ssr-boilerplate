// Where a sign-in goes afterwards. Whoever sends a visitor to the login page because they aren't signed in (the
// server's protected-page redirect, the browser's PrivateRoute, the resume route after a session ended) passes the
// page they asked for as `?next=`; the login page goes back there once signed in. Shared by server and browser.

export const LOGIN_PATH = "/auth/login";

/** Any origin works: it only shows whether a path, read as a browser reads it, stays on the same one. */
const SAME_ORIGIN = "http://same.origin";

/** `path` as a browser reads it (`\` is `/`, tabs and newlines dropped, dot segments resolved), or null when it leaves this site. */
function parseOnThisSite(path: string): URL | null {
    let url: URL;
    try {
        url = new URL(path, SAME_ORIGIN);
    } catch {
        return null;
    }
    if (url.origin !== SAME_ORIGIN) return null;
    // Dot-segment normalization (`/.//evil.example`, `/..//evil.example`) can yield a
    // leading "//" pathname while keeping the origin, which browsers treat as a host.
    return url.pathname.startsWith("//") ? null : url;
}

function isApiPath({ pathname }: URL): boolean {
    const path = pathname.toLowerCase();
    return path === "/api" || path.startsWith("/api/");
}

/**
 * A path on this site only (no other host, scheme, `//host` or `/\host`), never an /api path (which would loop or
 * hit the backend). Anything else → "/". Used by the resume route (AD-25) and, through `afterLoginPath`, by login.
 * AD-37: every value from the URL or the user goes through here before a navigation, a link or a redirect.
 */
export function safeNext(value: unknown): string {
    if (typeof value !== "string" || !value.startsWith("/")) return "/";
    const url = parseOnThisSite(value);
    if (!url) return "/";
    // The same check on the decoded path: `/%09/evil.example` stays here as written, but is another
    // host for anything that decodes it on the way. A path that can't be decoded is no page of ours.
    let decoded: string;
    try {
        decoded = decodeURIComponent(url.pathname);
    } catch {
        return "/";
    }
    const decodedUrl = parseOnThisSite(decoded);
    if (!decodedUrl || isApiPath(url) || isApiPath(decodedUrl)) return "/";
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
    // Compare the decoded path, as the router matches it (`/%61uth/login` is the login page).
    // It always decodes: `safeNext` has refused every path that doesn't.
    const pathname = decodeURIComponent(path.split(/[?#]/)[0]).toLowerCase();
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
