// @vitest-environment node
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "./app";
import { DEV_API_BASE_URL } from "./startupEnv";

// The process entry itself (AD-39): the guards only protect a server if it stops on them before it listens.
const { createApp, createMetrics, createShutdown, listen, loadDotenv, serveMetrics, shutdown } = vi.hoisted(() => {
    const listen = vi.fn((..._args: unknown[]) => ({}) as { keepAliveTimeout?: number });
    const shutdown = vi.fn();
    return {
        listen,
        createApp: vi.fn(() => ({ listen })),
        loadDotenv: vi.fn(),
        createMetrics: vi.fn(() => "the metrics"),
        serveMetrics: vi.fn(),
        shutdown,
        createShutdown: vi.fn((..._args: unknown[]) => shutdown),
    };
});
vi.mock("./shutdown", () => ({ createShutdown }));
vi.mock("./app", () => ({ createApp }));
vi.mock("./metrics", () => ({ createMetrics, serveMetrics }));
vi.mock("./clientAssets", () => ({
    readClientAssets: () => ({ js: ["/_app/bundle.x.js"], css: "/_app/styles.x.css", pages: {} }),
}));
vi.mock("dotenv", () => ({ default: { config: loadDotenv } })); // never this machine's .env

class Exit extends Error {}

async function startServer(env: Record<string, string | undefined>) {
    const keys = [
        "NODE_ENV",
        "API_BASE_URL",
        "MOCK_AUTH",
        "ALLOW_MOCK_AUTH_IN_PRODUCTION",
        "LIVE_RELOAD",
        "CSP_REPORT_ONLY",
        "METRICS_ADDRESS",
        "PORT",
    ];
    for (const key of keys) vi.stubEnv(key, env[key]);
    vi.spyOn(process, "on").mockReturnValue(process); // no signal handlers left on the test worker
    const exit = vi.spyOn(process, "exit").mockImplementation(() => {
        throw new Exit(); // like the real one, nothing after it runs
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await import("./server").catch((e) => {
        if (!(e instanceof Exit)) throw e;
    });
    const text = (spy: typeof error) => spy.mock.calls.map(([line]) => String(line)).join("\n");
    return { exit, errors: text(error), warnings: text(warn) };
}

describe("server start (AD-39)", () => {
    beforeEach(() => {
        vi.resetModules();
        createApp.mockClear();
        listen.mockClear();
        createMetrics.mockClear();
        serveMetrics.mockClear();
        createShutdown.mockClear().mockReturnValue(shutdown);
        shutdown.mockClear();
        return () => vi.unstubAllEnvs();
    });

    it("stops with exit code 1 before listening when production has no API_BASE_URL, and logs the key", async () => {
        const { exit, errors } = await startServer({ NODE_ENV: "production" });
        expect(exit).toHaveBeenCalledWith(1);
        expect(errors).toContain("refusing to start: API_BASE_URL is not set");
        expect(createApp).not.toHaveBeenCalled();
        expect(listen).not.toHaveBeenCalled();
    });

    it("stops with exit code 1 before listening when production has MOCK_AUTH=true alone, and logs the flag", async () => {
        const { exit, errors } = await startServer({
            NODE_ENV: "production",
            API_BASE_URL: "http://api:8080",
            MOCK_AUTH: "true",
        });
        expect(exit).toHaveBeenCalledWith(1);
        expect(errors).toContain("ALLOW_MOCK_AUTH_IN_PRODUCTION=true");
        expect(listen).not.toHaveBeenCalled();
    });

    it("logs every problem before it stops, not only the first", async () => {
        const { exit, errors } = await startServer({ NODE_ENV: "production", MOCK_AUTH: "true" });
        expect(exit).toHaveBeenCalledWith(1);
        expect(errors).toContain("refusing to start: API_BASE_URL is not set");
        expect(errors).toContain("refusing to start: MOCK_AUTH=true in production");
    });

    it("reads .env before it decides: a key set only there counts", async () => {
        loadDotenv.mockImplementationOnce(() => {
            process.env.API_BASE_URL = "http://from-dotenv:8080";
        });
        const { exit } = await startServer({ NODE_ENV: "production" });
        expect(exit).not.toHaveBeenCalled();
        expect(createApp).toHaveBeenCalledWith(expect.objectContaining({ apiBaseUrl: "http://from-dotenv:8080" }));
    });

    it("reads .env without a line of the package's own in the log", async () => {
        const { config } = await vi.importActual<typeof import("dotenv")>("dotenv");
        const print = vi.spyOn(console, "log").mockImplementation(() => {});
        loadDotenv.mockImplementationOnce((options?: object) => void config({ ...options, path: "no-such.env" }));
        const { errors, warnings } = await startServer(PRODUCTION);
        expect(loadDotenv).toHaveBeenCalled();
        expect(print).not.toHaveBeenCalled();
        expect(errors + warnings).toBe("");
    });

    it("listens in development with the mock and no API_BASE_URL, on the default backend address", async () => {
        const { exit } = await startServer({ NODE_ENV: "development", MOCK_AUTH: "true" });
        expect(exit).not.toHaveBeenCalled();
        expect(createApp).toHaveBeenCalledWith(
            expect.objectContaining({ mockAuth: true, apiBaseUrl: DEV_API_BASE_URL })
        );
        expect(listen).toHaveBeenCalledTimes(1);
    });

    it("listens in production with the mock when both flags are set, with the warning in the log", async () => {
        const { exit, warnings } = await startServer({
            NODE_ENV: "production",
            API_BASE_URL: "http://api:8080",
            MOCK_AUTH: "true",
            ALLOW_MOCK_AUTH_IN_PRODUCTION: "true",
        });
        expect(exit).not.toHaveBeenCalled();
        expect(warnings).toContain("MOCK_AUTH=true");
        expect(createApp).toHaveBeenCalledWith(
            expect.objectContaining({ mockAuth: true, apiBaseUrl: "http://api:8080" })
        );
        expect(listen).toHaveBeenCalledTimes(1);
    });

    it("only reports page policy violations with CSP_REPORT_ONLY=true, and the log says nothing is blocked (AD-40)", async () => {
        const { warnings } = await startServer({
            NODE_ENV: "production",
            API_BASE_URL: "http://api:8080",
            CSP_REPORT_ONLY: "true",
        });
        expect(createApp).toHaveBeenCalledWith(expect.objectContaining({ cspReportOnly: true }));
        expect(warnings).toMatch(/CSP_REPORT_ONLY=true.*nothing is blocked/);
        expect(listen).toHaveBeenCalledTimes(1);
    });

    it.each([undefined, "", "1", "TRUE", "yes", "false"])(
        "enforces the page policy with CSP_REPORT_ONLY %j, without a warning (AD-40)",
        async (value) => {
            const { warnings } = await startServer({
                NODE_ENV: "production",
                API_BASE_URL: "http://api:8080",
                CSP_REPORT_ONLY: value,
            });
            expect(createApp).toHaveBeenCalledWith(expect.objectContaining({ cspReportOnly: false }));
            expect(warnings).not.toContain("CSP_REPORT_ONLY");
        }
    );

    it.each([
        [
            "one JSON object per line in production",
            { NODE_ENV: "production", API_BASE_URL: "http://api:8080" },
            /^\{.*"msg":"\[x\] failed".*\}$/,
        ],
        ["plain text in development", { NODE_ENV: "development", MOCK_AUTH: "true" }, /^\[x\] failed$/],
    ])("logs %s (AD-43)", async (_case, env, line) => {
        await startServer(env);
        const { log } = await import("./log"); // the copy the server just set up
        log("ERROR", "[x] failed");
        expect(vi.mocked(console.error).mock.lastCall?.[0]).toMatch(line);
    });

    it("logs a promise nobody waited for and goes on: one page's mistake must not end every other visitor's request", async () => {
        const { exit } = await startServer({ NODE_ENV: "development", MOCK_AUTH: "true" });
        const [, onRejection] =
            vi.mocked(process.on).mock.calls.find(([event]) => String(event) === "unhandledRejection") ?? [];
        const reason = new Error("second call failed");
        (onRejection as (err: unknown) => void)(reason);
        expect(console.error).toHaveBeenLastCalledWith("[server] unhandled rejection", reason);
        expect(exit).not.toHaveBeenCalled();
    });

    it("logs an error nobody caught like every other one, then ends, so Docker starts it again", async () => {
        const { exit } = await startServer({ NODE_ENV: "production", API_BASE_URL: "http://api:8080" });
        const [, onException] =
            vi.mocked(process.on).mock.calls.find(([event]) => String(event) === "uncaughtException") ?? [];
        expect(() => (onException as (err: unknown) => void)(new Error("a timer broke"))).toThrow(Exit);
        expect(JSON.parse(String(vi.mocked(console.error).mock.lastCall?.[0]))).toMatchObject({
            level: "ERROR",
            msg: "[server] uncaught exception, stopping",
            err: "Error: a timer broke",
        });
        expect(exit).toHaveBeenLastCalledWith(1);
    });

    it("reads the maps of its scripts from a folder that isn't public", async () => {
        await startServer({ NODE_ENV: "production", API_BASE_URL: "http://api:8080" });
        const [{ sourceMapsDir, clientDir }] = vi.mocked(createApp).mock.lastCall as unknown as [AppConfig];
        expect(sourceMapsDir).toMatch(/dist.source-maps$/);
        expect(path.relative(clientDir, sourceMapsDir as string)).toMatch(/^\.\./);
    });

    it.each([
        ["in development, started by npm run dev", { NODE_ENV: "development", MOCK_AUTH: "true" }, true, true],
        ["never in development started by hand", { NODE_ENV: "development", MOCK_AUTH: "true" }, false, false],
        [
            "never in production, whatever started it",
            { NODE_ENV: "production", API_BASE_URL: "http://api:8080" },
            true,
            false,
        ],
    ])("stops when the process that started it closes its channel: %s", async (_case, env, connected, stops) => {
        const before = Object.getOwnPropertyDescriptor(process, "connected");
        Object.defineProperty(process, "connected", { value: connected, configurable: true });
        try {
            await startServer(env);
        } finally {
            if (before) Object.defineProperty(process, "connected", before);
            else Reflect.deleteProperty(process, "connected");
        }
        for (const [event, listener] of vi.mocked(process.on).mock.calls)
            if (String(event) === "disconnect") (listener as () => void)();
        expect(shutdown).toHaveBeenCalledTimes(stops ? 1 : 0);
    });

    it.each([
        [
            "0.3 s in development, or an open tab would hold up every restart",
            { NODE_ENV: "development", MOCK_AUTH: "true" },
            { graceMs: 300 },
        ],
        ["the full time in production", { NODE_ENV: "production", API_BASE_URL: "http://api:8080" }, {}],
    ])("gives open connections %s when it stops", async (_case, env, options) => {
        await startServer(env);
        expect(createShutdown.mock.calls.map(([, given]) => given)).toEqual([options]);
    });

    it("listens in production against the real backend with only API_BASE_URL set", async () => {
        const { exit } = await startServer({ NODE_ENV: "production", API_BASE_URL: "http://api:8080" });
        expect(exit).not.toHaveBeenCalled();
        expect(createApp).toHaveBeenCalledWith(
            expect.objectContaining({ mockAuth: false, apiBaseUrl: "http://api:8080" })
        );
        expect(listen).toHaveBeenCalledTimes(1);
    });

    const PRODUCTION = { NODE_ENV: "production", API_BASE_URL: "http://api:8080" };

    it("keeps no metrics and opens no second port unless METRICS_ADDRESS is set", async () => {
        await startServer(PRODUCTION);
        expect(createApp).toHaveBeenCalledWith(expect.objectContaining({ metrics: undefined }));
        expect(createMetrics).not.toHaveBeenCalled();
        expect(serveMetrics).not.toHaveBeenCalled();
    });

    it("serves the metrics the app counts on METRICS_ADDRESS", async () => {
        await startServer({ ...PRODUCTION, METRICS_ADDRESS: ":9091" });
        expect(createApp).toHaveBeenCalledWith(expect.objectContaining({ metrics: "the metrics" }));
        expect(serveMetrics).toHaveBeenCalledExactlyOnceWith("the metrics", { port: 9091 }, expect.any(Function));
    });

    it("keeps an idle connection longer than nginx does (60 s), so nginx never sends a request on a closed one", async () => {
        await startServer(PRODUCTION);
        expect(listen.mock.results[0].value.keepAliveTimeout).toBeGreaterThan(60_000);
    });

    it.each([
        ["the app", "PORT=3000", () => listen.mock.lastCall?.[1]],
        ["the metrics", "METRICS_ADDRESS", () => serveMetrics.mock.lastCall?.[2]],
    ])("stops with exit code 1 when the port of %s is taken, and logs the key", async (_whose, key, callback) => {
        const { exit } = await startServer({ ...PRODUCTION, METRICS_ADDRESS: ":9091" });
        expect(() => callback()(new Error("listen EADDRINUSE"))).toThrow(Exit);
        expect(exit).toHaveBeenCalledWith(1);
        expect(vi.mocked(console.error).mock.lastCall?.[0]).toBe(
            `[server] refusing to start: ${key}: listen EADDRINUSE`
        );
    });
});
