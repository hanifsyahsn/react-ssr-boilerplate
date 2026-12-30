import express from "express";
import type { ErrorRequestHandler, Express, Request, Response } from "express";
import { APP_VERSION } from "../version";
import { MAX_REPORTS_LOGGED_PER_VISITOR, log, perMinute, visitorOf } from "./log";
import { requestIdOf } from "./requestId";

// AD-43: an error in a visitor's browser ends up in our own server log. The page's inline script sends it here
// (CLIENT_ERROR_SCRIPT); no other site is involved, and who the visitor is is never sent or logged.

export const CLIENT_ERROR_PATH = "/client-errors";

/** Largest report read; the script cuts its texts far below this. */
const MAX_BODY = "32kb";
export const MAX_CLIENT_ERRORS_LOGGED_PER_MINUTE = 60;
/** Per page load: a component that throws on every render must not send hundreds. */
export const MAX_REPORTS_PER_PAGE = 10;

/**
 * First in `<head>`, so it also hears a bundle that breaks before React runs. Plain old JavaScript: a browser too old
 * for the bundle is exactly what it should still report. `window.__reportError` is for errors React catches itself
 * (the AD-28 boundary); a hydration mismatch arrives as a normal `error` event.
 * Left out: browser extensions, `ResizeObserver loop` (harmless) and "Script error." without a stack (another site's
 * script, the browser hides the rest). Each error once per page load.
 */
export const CLIENT_ERROR_SCRIPT = `(function(){var left=${MAX_REPORTS_PER_PAGE},seen=Object.create(null);
function send(kind,e,text){try{
var m=String((e&&e.message)||text||e)||"(no message)",s=String((e&&e.stack)||""),k=m+s;
if(/-extension:\\/\\//.test(s)||/^ResizeObserver loop/.test(m)||(!s&&/^Script error\\.?$/.test(m)))return;
if(left<1||seen[k])return;seen[k]=1;left--;
var body=JSON.stringify({kind:kind,name:String((e&&e.name)||""),message:m.slice(0,1000),stack:s.slice(0,8000),page:location.pathname,version:${JSON.stringify(APP_VERSION)}});
navigator.sendBeacon(${JSON.stringify(CLIENT_ERROR_PATH)},new Blob([body],{type:"application/json"}))}catch(_){}}
addEventListener("error",function(e){send("error",e.error,e.message)});
addEventListener("unhandledrejection",function(e){send("promise",e.reason)});
window.__reportError=function(e){send("render",e)}})();`;

/**
 * Text from a browser, made fit to keep in a log: an error message can quote what the user typed, or a URL with a
 * one-time token. Queries, email addresses and anything long enough to be a token go, and so do control characters.
 * Every pattern is bounded, so a crafted report can't keep the server busy.
 */
export function redact(value: unknown, maxLength: number): string | undefined {
    if (typeof value !== "string" || value === "") return undefined;
    // Cut last: a cut first could leave half a token, too short to be recognised. MAX_BODY bounds the text.
    return value
        .replace(/[?#]\S+/g, "?[query]") // up to the next space: a query may hold ) and ' as they are
        .replace(/[\w.+%-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63})+/g, "[email]")
        .replace(/[\w-]{32,}/g, "[long value]")
        .replace(/[^\x20-\x7e\n\u00a0-\uffff]/g, "?")
        .slice(0, maxLength);
}

/** `POST /client-errors`: one log line per report, then 204. A body that isn't a report gets an empty 4xx, no line. */
export function registerClientErrors(
    app: Express,
    { onReport, readStack = (stack) => stack }: { onReport?: () => void; readStack?: (stack: string) => string } = {}
): void {
    const mayLog = perMinute(
        MAX_CLIENT_ERRORS_LOGGED_PER_MINUTE,
        () => log("WARN", "[client] too many reports, not all of this minute are logged"),
        MAX_REPORTS_LOGGED_PER_VISITOR
    );

    const refuse: ErrorRequestHandler = (err, _req, res, _next) => {
        // Not Express's own handler: it logs a stack for every malformed or oversized body.
        res.status(typeof err?.status === "number" ? err.status : 400).end();
    };

    app.post(
        CLIENT_ERROR_PATH,
        // JSON only: another site's page can't send that here without asking first (CORS), and nobody answers that.
        express.json({ type: "application/json", limit: MAX_BODY }),
        (req: Request, res: Response) => {
            const report = (req.body ?? {}) as Record<string, unknown>;
            const message = redact(report.message, 500);
            if (!message) {
                res.status(400).end();
                return;
            }
            onReport?.();
            if (mayLog(visitorOf(req))) {
                const stack = redact(report.stack, 4000);
                log("ERROR", "[client] error", {
                    request_id: requestIdOf(req),
                    kind: redact(report.kind, 20),
                    err: [redact(report.name, 50), message].filter(Boolean).join(": "),
                    page: typeof report.page === "string" ? redact(report.page.split(/[?#]/)[0], 200) : undefined,
                    version: redact(report.version, 30),
                    browser: redact(req.get("user-agent"), 300),
                    stack: stack && readStack(stack),
                });
            }
            res.status(204).end();
        },
        refuse
    );
}
