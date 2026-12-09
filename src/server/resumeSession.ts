import type { Request, RequestHandler, Response } from "express";
import { ACCESS_COOKIE, ACCOUNT_INACTIVE, JSON_API, REFRESH_COOKIE, TERMINAL_SESSION_CODES } from "../service/session";
import { clearSession, isValidRefreshToken, issueSession, apiError } from "./mockAuth";
import { forwardedFor, SSR_ME_TIMEOUT_MS } from "./ssrSession";
import type { JsonApiErrorResponse } from "../types/jsonApi";

/**
 * AD-25: a page load whose access token expired is refreshed on the server, so
 * the first HTML is already signed in (no loader). The refresh cookie's path is
 * /api/auth, so page requests never carry it; the page redirects here (a path
 * under /api/auth, so the browser sends the refresh cookie), this route
 * refreshes against the backend, passes its Set-Cookie on and goes back.
 * This is the one /api/auth path the /api proxy never forwards.
 *
 * A GET that refreshes is safe only because the refresh cookie is SameSite=Lax:
 * another site can't trigger it from an image or iframe, only by a top-level
 * navigation, and then it just rotates that user's own cookies. A refresh
 * cookie with SameSite=None must not use this route as is (AD-25 condition).
 */
export const RESUME_PATH = "/api/auth/resume";
export const LOGIN_PATH = "/auth/login";

/** "Just resumed" marker: a page whose new token is rejected too renders CHECKING instead of redirecting again. */
export const RESUMED_COOKIE = "app-resumed";
export const RESUMED_MAX_AGE_MS = 15_000;
export const RESUMED_COOKIE_OPTIONS = { httpOnly: true, sameSite: "lax" as const, path: "/" };

/** `?reason=` on the login page: only this code shows a notice (fixed text, never taken from the URL). */
const LOGIN_REASON_NOTICES: ReadonlyMap<string, string> = new Map([
    [ACCOUNT_INACTIVE, "Your account is no longer active."],
]);

/** The login page's notice for `?reason=<code>`, or null for any other value. */
export function loginReasonNotice(reason: unknown): string | null {
    return typeof reason === "string" ? (LOGIN_REASON_NOTICES.get(reason) ?? null) : null;
}

export function resumeUrl(originalUrl: string): string {
    return `${RESUME_PATH}?next=${encodeURIComponent(originalUrl)}`;
}

/**
 * Where the resume route may send the browser back to: a path on this site
 * only (no other host, scheme, `//host` or `/\host`), never an /api path
 * (which would loop or hit the backend). Anything else → "/".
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

export interface RefreshResult {
    status: number;
    body: unknown;
}

/**
 * Calls the backend's refresh for this browser and puts every Set-Cookie it
 * answers with on `res` unchanged (Max-Age included, so a sliding session keeps
 * sliding). Throws on a network error or timeout.
 */
export type Refresher = (req: Request, res: Response) => Promise<RefreshResult>;

export function backendRefresher(apiBaseUrl: string, timeoutMs = SSR_ME_TIMEOUT_MS): Refresher {
    return async (req, res) => {
        const headers: Record<string, string> = { Accept: JSON_API };
        if (req.headers.cookie) headers.Cookie = req.headers.cookie;
        const xff = forwardedFor(req);
        if (xff) headers["X-Forwarded-For"] = xff;
        const userAgent = req.get("user-agent");
        if (userAgent) headers["User-Agent"] = userAgent;

        const upstream = await fetch(`${apiBaseUrl.replace(/\/+$/, "")}/api/auth/refresh`, {
            method: "POST",
            headers,
            signal: AbortSignal.timeout(timeoutMs),
        });
        for (const cookie of upstream.headers.getSetCookie()) res.append("Set-Cookie", cookie);
        const body: unknown = await upstream.json().catch(() => null);
        return { status: upstream.status, body };
    };
}

/** MOCK_AUTH=true: the mock's refresh, in-process (same cookies and codes as `POST /api/auth/refresh` there). */
export const mockRefresher: Refresher = async (req, res) => {
    if (!isValidRefreshToken(req.cookies?.[REFRESH_COOKIE])) {
        clearSession(res);
        return {
            status: 401,
            body: apiError(401, "session_expired", "Unauthorized", "Your session has expired. Please log in again."),
        };
    }
    issueSession(res);
    return { status: 200, body: { meta: {} } };
};

/**
 * GET /api/auth/resume?next=<page>:
 * - refreshed, or `refresh_superseded` (another tab refreshed a moment ago and
 *   its cookies are already in the browser) → back to `next`;
 * - a session-end code (the backend cleared the cookies) → the login page,
 *   with `?reason=account_inactive` when the account was deactivated;
 * - anything else (5xx, network, timeout) → back to `next`: the marker cookie
 *   makes that page render CHECKING, so a backend hiccup never logs anyone out.
 */
export function createResumeHandler(refresh: Refresher): RequestHandler {
    return async (req, res, nextHandler) => {
        // Exact-case / exact-path match only: browser cookie Path=/api/auth is case-sensitive,
        // so /API/auth/resume would arrive without app-refresh-token and log the user out.
        if (req.path !== RESUME_PATH) return nextHandler();

        // Only GET is allowed: HEAD would otherwise hit app.get and rotate the refresh token,
        // and non-GET methods must never fall through to the /api proxy.
        if (req.method !== "GET") {
            res.set("Allow", "GET");
            res.set("Cache-Control", "no-store");
            return res.status(405).end();
        }

        const next = safeNext(req.query.next);
        // Every answer carries Set-Cookie (or depends on cookies): a caching proxy must never store one.
        res.set("Cache-Control", "no-store");

        // Cross-site <img>/<iframe> sends no SameSite=Lax cookies: never call refresh (whose
        // 401 Set-Cookie Max-Age=0 would log the victim out) and emit no Set-Cookie.
        if (!req.cookies?.[REFRESH_COOKIE] && !req.cookies?.[ACCESS_COOKIE]) {
            return res.redirect(302, next);
        }

        res.cookie(RESUMED_COOKIE, "1", { ...RESUMED_COOKIE_OPTIONS, maxAge: RESUMED_MAX_AGE_MS });

        let result: RefreshResult;
        try {
            result = await refresh(req, res);
        } catch (err) {
            console.error("[resume] refresh failed:", err);
            return res.redirect(302, next);
        }

        // Refreshed, `refresh_superseded` (not a session end) and any other
        // answer all go back to `next`; only a session-end code goes to login.
        const code = (result.body as Partial<JsonApiErrorResponse> | null)?.errors?.[0]?.code;
        if (result.status === 401 && code && TERMINAL_SESSION_CODES.has(code)) {
            return res.redirect(302, LOGIN_REASON_NOTICES.has(code) ? `${LOGIN_PATH}?reason=${code}` : LOGIN_PATH);
        }
        return res.redirect(302, next);
    };
}

/** A real page navigation (not a favicon, script or API call): only these are sent to resume. */
export function isPageNavigation(req: Request): boolean {
    return req.method === "GET" && Boolean(req.get("accept")?.includes("text/html"));
}
