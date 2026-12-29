import type { Express, Response } from "express";
import { log } from "./log";
import { requestIdOf } from "./requestId";

/**
 * Calls `done` once the answer is out or the visitor is gone. That may be so already: whoever leaves while the static
 * files are looked through closes the answer before anything after them runs, and "close" never comes again.
 */
export function whenOver(res: Response, done: () => void): void {
    if (res.closed) done();
    else res.once("close", done);
}

/**
 * One `request` line per page and per /api call, in the shape of the Go backend's own (`method`, `path`, `status`,
 * `latency_ms`), so a slow or failing request can be found and set next to the backend's line with the same id.
 * Never the query (one-time tokens, `next`) nor who the visitor is: the backend knows that. Registered after the
 * static files, `/healthz` and the live reload stream, which would only be noise.
 */
export function registerRequestLog(app: Express): void {
    app.use((req, res, next) => {
        const start = performance.now();
        // Read now: a mounted router rewrites `req.url` while it runs.
        const path = req.originalUrl.split("?")[0];
        whenOver(res, () => {
            // Closed before the answer was out: the visitor left, or the backend broke off.
            const cancelled = !res.writableFinished;
            const level = cancelled ? "WARN" : res.statusCode >= 500 ? "ERROR" : "INFO";
            log(level, "request", {
                request_id: requestIdOf(req),
                method: req.method,
                path,
                status: res.statusCode,
                latency_ms: Math.round(performance.now() - start),
                ...(cancelled && { cancelled }),
            });
        });
        next();
    });
}
