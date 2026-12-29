import crypto from "node:crypto";
import express from "express";
import type { ErrorRequestHandler, Express, Request, Response } from "express";
import { ABOUT_URL } from "../pages/about/About";
import { MAX_REPORTS_LOGGED_PER_VISITOR, log, perMinute, visitorOf } from "./log";
import { requestIdOf } from "./requestId";

// AD-40: the script policy of every HTML page. The browser blocks what breaks it and posts each violation to
// CSP_REPORT_PATH, which logs one line. CSP_REPORT_ONLY=true reports without blocking.

export const CSP_REPORT_PATH = "/csp-report";

/** Largest report body read; a real one is 1-2 KB. */
const MAX_REPORT_BYTES = "16kb";
/** Log lines per minute: anyone can post here, and a flood must not push the real logs out of the rotation. */
export const MAX_REPORTS_LOGGED_PER_MINUTE = 60;
const MAX_FIELD_LENGTH = 200;

/**
 * Other origins the browser may call, taken from the code that calls them so an entry can't outlive it. Only the
 * About demo page's today; the backend is same-origin, behind `/api`.
 */
const CONNECT_ORIGINS = [new URL(ABOUT_URL).origin];

/** A fresh, unguessable value per response: only inline code the server wrote itself carries it. */
export function createNonce(): string {
    return crypto.randomBytes(16).toString("base64");
}

/**
 * The policy for one HTML response. An app that loads something else from another origin (an image CDN, a font)
 * adds that origin to its directive here. No `style-src-attr`: a `style="…"` attribute in server HTML or
 * `innerHTML` is a violation; styles set from script (React's `style` prop in the browser, `element.style`) are not.
 */
export function contentSecurityPolicy(nonce: string): string {
    return [
        "default-src 'self'",
        `script-src 'nonce-${nonce}' 'strict-dynamic'`,
        `style-src 'self' 'nonce-${nonce}'`,
        "img-src 'self' data:",
        ["connect-src 'self'", ...CONNECT_ORIGINS].join(" "),
        // The push service worker (AD-41). Named, or browsers fall back to script-src, where a URL carries no nonce.
        "worker-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
        `report-uri ${CSP_REPORT_PATH}`,
    ].join("; ");
}

/**
 * Sets the policy on an HTML answer. Enforced, it replaces the short `frame-ancestors 'none'` policy every answer
 * starts with (AD-27) and carries the same rule; with `reportOnly` that short one stays enforced next to it.
 */
export function setPagePolicy(res: Response, nonce: string, reportOnly: boolean): void {
    const header = reportOnly ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy";
    res.set(header, contentSecurityPolicy(nonce));
}

/** A report field for the log: no query or fragment (they can carry one-time tokens), printable, short. */
function forLog(value: unknown): string | undefined {
    if (typeof value !== "string" || value === "") return undefined;
    return value
        .split(/[?#]/, 1)[0]
        ?.replace(/[^\x20-\x7e]/g, "?")
        .slice(0, MAX_FIELD_LENGTH);
}

/** Code a browser extension put into the page: not ours, and it would keep the log from ever being quiet. */
const isFromExtension = (value: unknown) => typeof value === "string" && /^[a-z-]+-extension(:|$)/.test(value);

/**
 * `POST /csp-report`: logs one line per violation a browser reports and answers 204. Registered before the
 * proxy with its own body parser. A body that is not a report gets an empty 4xx and no log line.
 */
export function registerCspReport(app: Express, onReport?: () => void): void {
    const mayLog = perMinute(
        MAX_REPORTS_LOGGED_PER_MINUTE,
        () => log("WARN", "[csp] too many reports, not all of this minute are logged"),
        MAX_REPORTS_LOGGED_PER_VISITOR
    );

    const logReport = (req: Request, report: Record<string, unknown>) => {
        if (!mayLog(visitorOf(req))) return;
        log("WARN", "[csp] violation", {
            request_id: requestIdOf(req),
            directive: forLog(report["effective-directive"]) ?? forLog(report["violated-directive"]),
            blocked: forLog(report["blocked-uri"]),
            page: forLog(report["document-uri"]),
            source: forLog(report["source-file"]),
            line: typeof report["line-number"] === "number" ? report["line-number"] : undefined,
        });
    };

    const refuse: ErrorRequestHandler = (err, _req, res, _next) => {
        // Not Express's own handler: it logs a stack for every malformed or oversized body.
        res.status(typeof err?.status === "number" ? err.status : 400).end();
    };

    app.post(
        CSP_REPORT_PATH,
        express.json({ type: "application/csp-report", limit: MAX_REPORT_BYTES }),
        (req: Request, res: Response) => {
            const report: unknown = req.body?.["csp-report"];
            if (typeof report !== "object" || report === null || Array.isArray(report)) {
                res.status(400).end();
                return;
            }
            const fields = report as Record<string, unknown>;
            if (!isFromExtension(fields["source-file"]) && !isFromExtension(fields["blocked-uri"])) {
                onReport?.();
                logReport(req, fields);
            }
            res.status(204).end();
        },
        refuse
    );
}
