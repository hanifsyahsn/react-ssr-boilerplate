import http from "node:http";
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from "@prometheus-io/client";
import type { Express } from "express";
import { matchPage } from "../matchRoute";
import { APP_VERSION } from "../version";
import { apiRouteOf } from "./apiAllowlist";
import { log } from "./log";
import { whenOver } from "./requestLog";
import { RESUME_PATH } from "./resumeSession";
import type { ListenAddress } from "./startupEnv";

// Numbers for Prometheus and Grafana, off unless METRICS_ADDRESS is set. The first four have the names, labels and
// buckets of the Go backend's, so one dashboard and one set of alert rules serve both.
// Labels only from a list that is known beforehand, never a path, an address, an id or an error's text: every new value
// is a series that stays in memory, and whoever reaches the port can read them.

const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
/** A path no route is for. Anyone can invent them, so they share one value. */
const UNMATCHED = "unmatched";
/** Closed before the answer was out (the visitor left, the backend broke off): not a 200, and nobody's 5xx. */
const CANCELLED = "499";

const FAILURES = ["session_check", "page_data", "render"] as const;
const REPORTS = ["error", "csp"] as const;

export interface Metrics {
    registry: Registry;
    /** Times the rendering of one page, without the wait for its data. Runs `render` and returns what it returns. */
    timeRender: <T>(route: string | undefined, render: () => T) => T;
    /** Something this server could not do for a page. Counted always; the log lines are limited per minute. */
    countFailure: (kind: (typeof FAILURES)[number]) => void;
    /** What a visitor's browser reported: a script error, or something the page policy blocked. */
    countReport: (kind: (typeof REPORTS)[number]) => void;
    /** Counts every request that comes after it. */
    register: (app: Express) => void;
}

/** The page's or endpoint's own pattern, `/notes/:id`, never the path. */
function routeOf(method: string, path: string, status: number): string {
    if (path === RESUME_PATH) return RESUME_PATH;
    if (path === "/api" || path.startsWith("/api/")) return apiRouteOf(method, path) ?? UNMATCHED;
    // 414: refused for its length before any matching (MAX_PAGE_PATH_LENGTH), so not matched here either.
    if ((method !== "GET" && method !== "HEAD") || status === 414) return UNMATCHED;
    return pageLabel(matchPage(path).route?.path);
}

const pageLabel = (path: string | undefined) => (path === undefined || path === "*" ? UNMATCHED : path);

export function createMetrics(): Metrics {
    const registry = new Registry();
    const registers = [registry];
    collectDefaultMetrics({ register: registry }); // memory, CPU, event loop delay, garbage collection

    new Gauge({ name: "app_build_info", help: "1, with the version that runs", labelNames: ["version"], registers })
        .labels(APP_VERSION)
        .set(1);
    const requests = new Counter({
        name: "http_requests_total",
        help: "Pages and /api calls answered",
        labelNames: ["method", "route", "status"],
        registers,
    });
    const duration = new Histogram({
        name: "http_request_duration_seconds",
        help: "Time from the request to the end of its answer",
        labelNames: ["method", "route"],
        buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
        registers,
    });
    const inFlight = new Gauge({
        name: "http_requests_in_flight",
        help: "Pages and /api calls being answered now",
        registers,
    });
    const render = new Histogram({
        name: "ssr_render_duration_seconds",
        help: "Time React needs for a page's HTML, without the wait for its data",
        labelNames: ["route"],
        buckets: [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1],
        registers,
    });
    const failures = new Counter({
        name: "ssr_failures_total",
        help: "Session checks and page data the backend did not give, and pages that could not be rendered",
        labelNames: ["kind"],
        registers,
    });
    const reports = new Counter({
        name: "browser_reports_total",
        help: "Script errors and page policy violations reported by visitors' browsers",
        labelNames: ["kind"],
        registers,
    });
    // At 0 from the start: a series that first appears at 1 is no increase, so the first failure would raise no alert.
    for (const kind of FAILURES) failures.inc({ kind }, 0);
    for (const kind of REPORTS) reports.inc({ kind }, 0);

    return {
        registry,
        timeRender: (route, renderPage) => {
            const stop = render.startTimer({ route: pageLabel(route) });
            try {
                return renderPage();
            } finally {
                stop();
            }
        },
        countFailure: (kind) => failures.inc({ kind }),
        countReport: (kind) => reports.inc({ kind }),
        register: (app) => {
            app.use((req, res, next) => {
                const start = performance.now();
                // Read now: a mounted router rewrites `req.url` while it runs.
                const path = req.originalUrl.split("?")[0];
                inFlight.inc();
                whenOver(res, () => {
                    inFlight.dec();
                    const labels = {
                        method: METHODS.includes(req.method) ? req.method : "OTHER",
                        route: routeOf(req.method, path, res.statusCode),
                    };
                    requests.inc({ ...labels, status: res.writableFinished ? String(res.statusCode) : CANCELLED });
                    duration.observe(labels, (performance.now() - start) / 1000);
                });
                next();
            });
        },
    };
}

/**
 * `GET /metrics` on a port of its own, so no rule in nginx can open it to visitors by mistake: it has no login.
 * `onError`: it could not start, because the port is taken or the address is not this computer's. A later error (no file
 * handle left for a connection) is only logged: the visitors' pages don't depend on this.
 */
export function serveMetrics(
    { registry }: Pick<Metrics, "registry">,
    { host, port }: ListenAddress,
    onError: (error: Error) => void
): http.Server {
    const server = http.createServer(
        { headersTimeout: 5_000, requestTimeout: 10_000, keepAliveTimeout: 60_000, maxHeaderSize: 16 * 1024 },
        async (req, res) => {
            if (req.method !== "GET" || req.url?.split("?")[0] !== "/metrics") {
                res.writeHead(404).end();
                return;
            }
            try {
                const text = await registry.metrics();
                res.writeHead(200, { "Content-Type": registry.contentType }).end(text);
            } catch (error) {
                log("ERROR", "[metrics] could not be collected", {}, error);
                res.writeHead(500).end();
            }
        }
    );
    server.once("error", onError);
    server.once("listening", () => {
        server.off("error", onError);
        server.on("error", (error) => log("ERROR", "[metrics] listener failed", {}, error));
    });
    server.listen(port, host);
    return server;
}
