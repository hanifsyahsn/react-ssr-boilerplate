import type { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";
import type { Request, RequestHandler, Response } from "express";
import { createProxyMiddleware } from "http-proxy-middleware";
import { JSON_API } from "../service/session";
import { MAX_FAILURES_LOGGED_PER_MINUTE, log, perMinute } from "./log";
import { requestIdOf } from "./requestId";

/**
 * How long the backend may stay silent before it starts to answer: without a limit a backend that hangs leaves every
 * page waiting for good. Longer than any endpoint should need; shorter than the browser's own limit (`API_TIMEOUT_MS`
 * in src/service/api.ts), so the visitor gets this answer, with a request id, and not a bare timeout. An endpoint that
 * needs more names it in src/server/apiAllowlist.ts.
 */
export const BACKEND_TIMEOUT_MS = 30_000;

const TIMED_OUT = "BACKEND_TIMEOUT";

const failureBody = (status: 502 | 504) =>
    JSON.stringify({
        errors: [
            {
                status: String(status),
                code: status === 504 ? "gateway_timeout" : "bad_gateway",
                title: status === 504 ? "Gateway Timeout" : "Bad Gateway",
                detail: "The server is not responding. Please try again in a moment.",
            },
        ],
    });

interface ApiProxyOptions {
    apiBaseUrl: string;
    /** Which requests go to the backend; every other one is left to the next handler. */
    shouldForward: (path: string, req: IncomingMessage) => boolean;
    timeoutMs?: number;
    /** A call's own limit instead of `timeoutMs`, by method and path (no query). */
    timeoutFor?: (method: string, path: string) => number | undefined;
}

/**
 * Forwards an `/api` call with its path and body unchanged, with X-Forwarded-For / -Host / -Proto so the backend sees
 * the visitor's IP (it trusts them only from TRUSTED_PROXIES). When the backend can't be reached (502) or stays silent
 * (504) the browser gets a JSON:API error like the backend's own, and the server log a line.
 */
export function createApiProxy({
    apiBaseUrl,
    shouldForward,
    timeoutMs = BACKEND_TIMEOUT_MS,
    timeoutFor = () => undefined,
}: ApiProxyOptions): RequestHandler {
    const mayLog = perMinute(MAX_FAILURES_LOGGED_PER_MINUTE, () =>
        log("WARN", "[api] too many failures, the rest of this minute is not logged")
    );

    const logFailure = (msg: string, req: Request, status: number, err?: unknown) => {
        if (!mayLog()) return;
        const fields = {
            request_id: requestIdOf(req),
            method: req.method,
            path: req.originalUrl.split("?")[0],
            status,
        };
        log("ERROR", msg, fields, err);
    };

    // Calls that have an answer, begun by the backend or our own.
    const answered = new WeakSet<object>();

    const proxy = createProxyMiddleware<Request, Response>({
        target: apiBaseUrl,
        pathFilter: shouldForward,
        changeOrigin: true,
        xfwd: true,
        on: {
            proxyReq: (proxyReq, req, res) => {
                // The visitor went away: end the backend's work too. The library does so only while the request's own
                // body is still coming in, so an ordinary GET ran on.
                res.once("close", () => {
                    if (!res.writableEnded) proxyReq.destroy();
                });
                // The backend may close before it has read a whole upload (it refuses a body that is too big). The rest is
                // read and dropped then: a browser that can't finish sending may never get to the answer.
                proxyReq.once("close", () => req.resume());
                if (res.closed) {
                    proxyReq.destroy(); // already gone while the static files were looked through
                    return;
                }
                // On the socket, not `proxyReq.setTimeout` (nor the library's `proxyTimeout`, which uses it): that one
                // starts counting only once connected, so a host that drops packets would hold the call for minutes.
                // Every byte sent starts it anew, so a long upload is not cut off.
                const limit = timeoutFor(req.method, req.originalUrl.split("?")[0]) ?? timeoutMs;
                proxyReq.socket?.setTimeout(limit, () => {
                    proxyReq.destroy(Object.assign(new Error(`no answer within ${limit} ms`), { code: TIMED_OUT }));
                });
            },
            proxyRes: (proxyRes, req, res) => {
                answered.add(res);
                // It answers: no limit from here on, so a stream (SSE) may stay quiet for as long as it likes.
                proxyRes.socket?.setTimeout(0);
                // About the connection to the backend, not ours: copied, it would close the browser's in mid-upload.
                delete proxyRes.headers.connection;
                // Cut off half-way: the library would leave the browser waiting for the rest.
                proxyRes.on("close", () => {
                    if (proxyRes.complete || res.destroyed) return;
                    logFailure("[api] backend broke off its answer", req, res.statusCode);
                    res.destroy();
                });
            },
            // Not called when the visitor went away: that is no failure of the backend.
            error: (err: NodeJS.ErrnoException, req: Request, res: Response | Socket) => {
                // `close` above decides then. Not `headersSent`: the backend's headers may be set and not yet on their way,
                // and an answer of ours would go out with them.
                if (answered.has(res)) return;
                answered.add(res); // a second failure of the same call must not answer again: that throws
                const answer = res as ServerResponse; // a socket only for WebSockets, which are not forwarded
                const status = err.code === TIMED_OUT ? 504 : 502;
                logFailure("[api] backend failed", req, status, err);
                answer.writeHead(status, { "Content-Type": JSON_API, "Cache-Control": "no-store" });
                answer.end(failureBody(status));
            },
        },
    });

    return (req, res, next) => {
        // Node has answered `Expect: 100-continue` itself by now. Sent on, the library would skip `proxyReq` above.
        delete req.headers.expect;
        return proxy(req, res, next);
    };
}
