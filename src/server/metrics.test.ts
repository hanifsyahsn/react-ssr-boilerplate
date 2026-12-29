// @vitest-environment node
import http from "node:http";
import type { AddressInfo } from "node:net";
import express, { type Express } from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXPIRED_ACCESS, VALID_ACCESS, testApp } from "../test/testApp";
import { APP_VERSION } from "../version";
import { MAX_PAGE_PATH_LENGTH } from "./app";
import { MAX_CLIENT_ERRORS_LOGGED_PER_MINUTE } from "./clientErrors";
import { MAX_REPORTS_LOGGED_PER_MINUTE } from "./csp";
import { type Metrics, createMetrics, serveMetrics } from "./metrics";

// What Prometheus reads, against the real app with the pages of src/test/fixtureRoutes.tsx.
vi.mock("../routes", () => import("../test/fixtureRoutes"));

let metrics: Metrics;
let app: Express;
const open: http.Server[] = [];

beforeEach(() => {
    metrics = createMetrics();
    app = testApp({ metrics });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
    for (const server of open.splice(0)) {
        server.closeAllConnections();
        server.close();
    }
});

function listen(server: http.Server): Promise<string> {
    open.push(server);
    return new Promise((resolve) => {
        const ready = () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
        if (server.listening) ready();
        else server.once("listening", ready);
    });
}

/** The value of one series, e.g. `http_requests_total{method="GET",route="/",status="200"}`; undefined if it isn't there. */
async function value(series: string): Promise<number | undefined> {
    const line = (await metrics.registry.metrics()).split("\n").find((text) => text.startsWith(`${series} `));
    return line === undefined ? undefined : Number(line.slice(series.length + 1));
}
const requests = (method: string, route: string, status: number) =>
    value(`http_requests_total{method="${method}",route="${route}",status="${status}"}`);

describe("requests", () => {
    it.each([
        ["a page", "get", "/", "/", 200],
        ["a page asked for without its text", "head", "/", "/", 200],
        ["a page with an id in its address", "get", "/asked/anna?tab=2", "/asked/:name", 200],
        ["an address no page is for (200 is this fixture's own answer)", "get", "/wp-login.php", "unmatched", 200],
        ["a page whose address is too long", "get", `/asked/${"x".repeat(MAX_PAGE_PATH_LENGTH)}`, "unmatched", 414],
        ["a page asked for with another method", "post", "/one-time", "unmatched", 404],
        ["a protected page asked for by a guest", "get", "/secret", "/secret", 302],
        ["an endpoint", "get", "/api/me", "/api/me", 401],
        ["an endpoint with an id", "delete", "/api/me/sessions/7f3a", "/api/me/sessions/:id", 401],
        ["an endpoint that isn't on the list", "get", "/api/admin/users", "unmatched", 404],
        ["an encoded spelling of one that is", "get", "/api/%6De", "unmatched", 404],
        ["the server-side refresh", "get", "/api/auth/resume?next=%2F", "/api/auth/resume", 302],
        ["a page that breaks", "get", "/crash", "/crash", 500],
    ] as const)("counts %s by its pattern, never by its path", async (_what, method, url, route, status) => {
        const res = await request(app)[method](url);
        expect(res.status).toBe(status);
        const name = method.toUpperCase();
        expect(await requests(name, route, status)).toBe(1);
        expect(await value(`http_request_duration_seconds_count{method="${name}",route="${route}"}`)).toBe(1);
    });

    it("keeps nothing a visitor sent: no path, query, id or made-up method can become a label", async () => {
        const url = await listen(app.listen(0, "127.0.0.1"));
        await request(url).get("/secret-path-1?token=secret-token").set("Cookie", "app-access-token=secret-cookie");
        await request(url).get("/asked/secret-name").set("User-Agent", "secret-agent");
        await new Promise((resolve) => {
            http.request(`${url}/`, { method: "PROPFIND" }, (res) => res.resume().on("end", resolve)).end();
        });
        const text = await metrics.registry.metrics();
        expect(text).not.toContain("secret-");
        expect(text).not.toContain("PROPFIND");
        expect(await requests("OTHER", "unmatched", 404)).toBe(1);
    });

    it("leaves out files, /healthz and the reports of browsers, like the request log", async () => {
        for (const path of ["/_app/bundle.test1234.js", "/_app/gone.js", "/healthz"]) await request(app).get(path);
        await request(app).post("/client-errors").send({ message: "broken" });
        await request(app).post("/csp-report").set("Content-Type", "application/csp-report").send("{}");
        expect(await metrics.registry.metrics()).not.toMatch(/^http_requests_total\{/m);
    });

    it("counts a visitor who left before the answer as 499, and is then back at none in flight", async () => {
        const slow = testApp({ metrics, authLatencyMs: 300 });
        const url = await listen(slow.listen(0, "127.0.0.1"));
        const call = http.request(`${url}/api/auth/refresh`, { method: "POST" }).on("error", () => {});
        call.end();
        await vi.waitFor(async () => expect(await value("http_requests_in_flight")).toBe(1));
        call.destroy();
        await vi.waitFor(async () => expect(await value("http_requests_in_flight")).toBe(0));
        expect(await requests("POST", "/api/auth/refresh", 499)).toBe(1);
        expect(await requests("POST", "/api/auth/refresh", 200)).toBeUndefined();
    });

    it("counts one who left before the counting began, and doesn't keep them in flight for ever", async () => {
        const passed = vi.fn();
        const early = express();
        early.use((_req, res, next) => {
            res.once("close", () => next()); // what the search through the static files does when a visitor leaves
            call.destroy();
        });
        metrics.register(early);
        early.use(passed);
        const call = http.get(`${await listen(early.listen(0, "127.0.0.1"))}/`).on("error", () => {});
        await vi.waitFor(() => expect(passed).toHaveBeenCalled());
        expect(await value("http_requests_in_flight")).toBe(0);
        expect(await requests("GET", "/", 499)).toBe(1);
    });

    it("has the names, labels and buckets of the backend's metrics, so one dashboard reads both", async () => {
        await request(app).get("/");
        const text = await metrics.registry.metrics();
        expect(text).toMatch(/^http_requests_total\{method="GET",route="\/",status="200"\} 1$/m);
        const buckets = [
            ...text.matchAll(/^http_request_duration_seconds_bucket\{le="([^"]+)",method="GET",route="\/"\}/gm),
        ];
        expect(buckets.map(([, le]) => le).join(" ")).toBe("0.005 0.01 0.025 0.05 0.1 0.25 0.5 1 2.5 5 10 30 +Inf");
        expect(text).toMatch(/^http_requests_in_flight 0$/m);
        expect(text).toContain(`app_build_info{version="${APP_VERSION}"} 1`);
    });
});

describe("rendering", () => {
    it("is timed per page, also when it breaks, and not for a page that is only a redirect", async () => {
        await request(app).get("/asked/anna");
        await request(app).get("/crash");
        await request(app).get("/no-such-page");
        await request(app).get("/secret");
        for (const route of ["/asked/:name", "/crash", "unmatched"])
            expect(await value(`ssr_render_duration_seconds_count{route="${route}"}`), route).toBe(1);
        expect(await value('ssr_render_duration_seconds_count{route="/secret"}')).toBeUndefined();
    });

    it("doesn't include the wait for the page's data", async () => {
        await request(testApp({ metrics, pageDataTimeoutMs: 200 })).get("/endless-data");
        expect(await value('ssr_render_duration_seconds_sum{route="/endless-data"}')).toBeLessThan(0.15);
        expect(
            await value('http_request_duration_seconds_sum{method="GET",route="/endless-data"}')
        ).toBeGreaterThanOrEqual(0.19);
    });
});

describe("failures", () => {
    const failures = (kind: string) => value(`ssr_failures_total{kind="${kind}"}`);
    const reports = (kind: string) => value(`browser_reports_total{kind="${kind}"}`);

    it("are all there at 0 from the start, or the first one would not count as an increase", async () => {
        for (const kind of ["session_check", "page_data", "render"]) expect(await failures(kind), kind).toBe(0);
        for (const kind of ["error", "csp"]) expect(await reports(kind), kind).toBe(0);
    });

    it("counts a page that could not be rendered and one that went out without its data, each as its own", async () => {
        await request(app).get("/crash");
        expect([await failures("render"), await failures("page_data")]).toEqual([1, 0]);
        await request(app).get("/broken-data");
        expect([await failures("render"), await failures("page_data")]).toEqual([1, 1]);
        expect(await failures("session_check")).toBe(0);
    });

    it("counts a session check the backend didn't answer, but not a session that has simply run out", async () => {
        await request(app).get("/").set("Cookie", EXPIRED_ACCESS);
        expect(await failures("session_check")).toBe(0);
        await request(testApp({ metrics, mockAuth: false }))
            .get("/")
            .set("Cookie", VALID_ACCESS);
        expect(await failures("session_check")).toBe(1);
    });

    it("counts every script error a browser reports, also the ones past the log's limit", async () => {
        const times = MAX_CLIENT_ERRORS_LOGGED_PER_MINUTE + 5;
        for (let i = 0; i < times; i++) await request(app).post("/client-errors").send({ message: "broken" });
        await request(app).post("/client-errors").send({ nothing: true });
        expect(await reports("error")).toBe(times);
        expect(await reports("csp")).toBe(0);
    });

    it("counts what the page policy blocked, but not a browser extension's", async () => {
        const report = (fields: object) =>
            request(app)
                .post("/csp-report")
                .set("Content-Type", "application/csp-report")
                .send(JSON.stringify({ "csp-report": { "effective-directive": "script-src-elem", ...fields } }));
        const times = MAX_REPORTS_LOGGED_PER_MINUTE + 5; // more than the log takes
        for (let i = 0; i < times; i++) await report({ "blocked-uri": "inline" });
        await report({ "blocked-uri": "inline", "source-file": "chrome-extension" });
        await request(app).post("/csp-report").set("Content-Type", "application/csp-report").send("not json");
        expect(await reports("csp")).toBe(times);
    });
});

describe("where they can be read", () => {
    const serve = (onError = vi.fn()) => serveMetrics(metrics, { host: "127.0.0.1", port: 0 }, onError);

    it("GET /metrics on their own port, with the process's memory, CPU and event loop delay", async () => {
        const res = await request(await listen(serve())).get("/metrics");
        expect(res.status).toBe(200);
        expect(res.headers["content-type"]).toMatch(/^text\/plain; version=0\.0\.4/);
        for (const name of [
            "process_resident_memory_bytes",
            "process_cpu_seconds_total",
            "nodejs_eventloop_lag_p99_seconds",
            "http_requests_in_flight",
        ])
            expect(res.text, name).toMatch(new RegExp(`^${name} [\\d.e+-]+$`, "m"));
    });

    it.each([
        ["get", "/"],
        ["get", "/metrics/x"],
        ["post", "/metrics"],
    ] as const)("nothing else is on that port: %s %s", async (method, path) => {
        const res = await request(await listen(serve()))[method](path);
        expect(res.status).toBe(404);
        expect(res.text).toBe("");
    });

    it("never on the port visitors reach", async () => {
        const res = await request(app).get("/metrics");
        expect(res.status).toBe(200); // the fixture's page for unknown addresses
        expect(res.text).toContain("fallback");
        expect(res.text).not.toContain("http_requests_total");
    });

    it("says so when the port is taken", async () => {
        const first = serve();
        await listen(first);
        const onError = vi.fn();
        serveMetrics(metrics, { host: "127.0.0.1", port: (first.address() as AddressInfo).port }, onError);
        await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
        expect(onError.mock.calls[0][0]).toMatchObject({ code: "EADDRINUSE" });
    });

    it("a problem after the start is logged, and is no reason to stop the app", async () => {
        const onError = vi.fn();
        const server = serve(onError);
        const url = await listen(server);
        server.emit("error", new Error("accept EMFILE"));
        server.emit("error", new Error("accept EMFILE"));
        expect(onError).not.toHaveBeenCalled();
        expect(vi.mocked(console.error).mock.calls.join()).toContain("accept EMFILE");
        expect((await request(url).get("/metrics")).status).toBe(200);
    });

    it("answers 500 and logs why when they can't be collected, without the reason in the answer", async () => {
        const url = await listen(serve());
        vi.spyOn(metrics.registry, "metrics").mockRejectedValue(new Error("a collector broke"));
        const res = await request(url).get("/metrics");
        expect(res.status).toBe(500);
        expect(res.text).toBe("");
        expect(vi.mocked(console.error).mock.calls.join()).toContain("a collector broke");
    });
});
