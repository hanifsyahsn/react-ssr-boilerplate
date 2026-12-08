import type { Express } from "express";

/**
 * AD-27: headers every answer carries, set by the app itself (never left to
 * the host nginx, whose `add_header` silently vanish in some locations and on
 * error answers). HSTS stays with whoever terminates TLS.
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
    "X-Content-Type-Options": "nosniff",
    // Full URLs (`?next=`, tokens) never leak in Referer to other sites.
    "Referrer-Policy": "strict-origin-when-cross-origin",
    // No framing (clickjacking on signed-in pages). Browsers follow
    // frame-ancestors; X-Frame-Options covers older ones and any answer whose CSP
    // someone else replaces (Express's own fallback 404 sets `default-src 'none'`).
    // An app that must be framed names its framers in both instead.
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "frame-ancestors 'none'",
    // Turn off what the app doesn't use; add a feature here only when a page needs it.
    "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
};

/**
 * Registers the headers before every route (pages, `/api` proxy answers,
 * static files, 404, 500, `/healthz`). Only sets headers, never answers, so
 * nothing registered after it changes behaviour. A proxied `/api` answer
 * keeps the backend's own value for any of these it sends (the proxy copies
 * upstream headers over ours): the backend knows its answer best.
 * Also drops `X-Powered-By: Express` (tells attackers what to try).
 */
export function registerSecurityHeaders(app: Express): void {
    app.disable("x-powered-by");
    app.use((_req, res, next) => {
        for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
        next();
    });
}
