// @vitest-environment node
import { readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createShutdown } from "./shutdown";

// AD-15 / AD-18: what a SIGTERM from deploy.sh does to a running server.

const servers: http.Server[] = [];
afterEach(() => {
    for (const s of servers.splice(0)) {
        s.closeAllConnections();
        s.close();
    }
});

/** A real HTTP server on a free loopback port. */
function startServer(handler: http.RequestListener): Promise<{ server: http.Server; port: number }> {
    const server = http.createServer(handler);
    servers.push(server);
    return new Promise((resolve) => {
        server.listen(0, "127.0.0.1", () => resolve({ server, port: (server.address() as AddressInfo).port }));
    });
}

interface Answer {
    status?: number;
    body?: string;
    /** false when the connection was cut before the response ended. */
    complete?: boolean;
    /** Connection error code, e.g. ECONNREFUSED. */
    error?: string;
}

/** GET on its own connection (or `agent`'s). */
function get(port: number, path = "/", agent?: http.Agent): Promise<Answer> {
    return new Promise((resolve) => {
        const req = http.get({ host: "127.0.0.1", port, path, agent }, (res) => {
            let body = "";
            res.setEncoding("utf8");
            res.on("data", (chunk) => {
                body += chunk;
            });
            res.on("error", () => {}); // a cut stream reports "aborted"; `complete` tells the story
            res.on("close", () => resolve({ status: res.statusCode, body, complete: res.complete }));
        });
        req.on("error", (err: NodeJS.ErrnoException) => resolve({ error: err.code ?? err.message }));
    });
}

/** A server whose requests wait until the test lets them finish. */
async function startSlowServer() {
    const waiting: Array<() => void> = [];
    const { server, port } = await startServer((_req, res) => {
        waiting.push(() => res.end("done"));
    });
    return {
        server,
        port,
        /** Waits until `n` requests have arrived. */
        arrived: (n = 1) => vi.waitFor(() => expect(waiting.length).toBe(n)),
        finishAll: () => {
            for (const finish of waiting.splice(0)) finish();
        },
    };
}

const quiet = { log: () => {} };
/** Generous: under a loaded CI runner timers fire late. */
const EXIT_WAIT = { timeout: 4000 };

describe("graceful shutdown on SIGTERM / SIGINT", () => {
    it("lets a request in flight finish with its normal answer, then exits 0 without waiting for the grace period", async () => {
        const slow = await startSlowServer();
        // Keep-alive: once answered, the connection stays open and idle, which must not hold the exit.
        const agent = new http.Agent({ keepAlive: true });
        const inFlight = get(slow.port, "/", agent);
        await slow.arrived();

        const exit = vi.fn();
        const log = vi.fn();
        createShutdown(slow.server, { exit, log, graceMs: 60_000 })("SIGTERM");
        await new Promise((r) => setTimeout(r, 30));
        expect(exit).not.toHaveBeenCalled(); // waits for the request

        slow.finishAll();
        expect(await inFlight).toEqual({ status: 200, body: "done", complete: true });
        await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0), EXIT_WAIT); // long before the 60 s grace
        expect(exit).toHaveBeenCalledTimes(1);
        expect(log).not.toHaveBeenCalledWith(expect.stringContaining("still open"));
        agent.destroy();
    });

    it("stops accepting new connections as soon as the signal arrives", async () => {
        const slow = await startSlowServer();
        const inFlight = get(slow.port);
        await slow.arrived();

        createShutdown(slow.server, { ...quiet, exit: vi.fn() })("SIGTERM");
        const late = await get(slow.port);

        expect(late.error).toBe("ECONNREFUSED");
        slow.finishAll();
        await inFlight;
    });

    it("exits right away when only idle keep-alive connections are open, without waiting for the grace period", async () => {
        const { server, port } = await startServer((_req, res) => res.end("hi"));
        const agent = new http.Agent({ keepAlive: true });
        expect((await get(port, "/", agent)).status).toBe(200); // the socket now idles in the agent

        const exit = vi.fn();
        const log = vi.fn();
        createShutdown(server, { exit, log, graceMs: 60_000 })("SIGTERM");

        await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0), EXIT_WAIT); // long before the 60 s grace
        expect(log).not.toHaveBeenCalledWith(expect.stringContaining("still open"));
        agent.destroy();
    });

    it("gives a slow request 15 s, and is done well before Docker would kill the app", () => {
        vi.useFakeTimers();
        try {
            const server = { close: vi.fn(), closeIdleConnections: vi.fn(), closeAllConnections: vi.fn() };
            const exit = vi.fn();
            createShutdown(server as unknown as http.Server, { exit, ...quiet })("SIGTERM");
            vi.advanceTimersByTime(14_900);
            expect(server.closeAllConnections).not.toHaveBeenCalled();
            vi.advanceTimersByTime(200);
            expect(server.closeAllConnections).toHaveBeenCalledTimes(1);
            expect(exit).toHaveBeenCalledWith(0);
        } finally {
            vi.useRealTimers();
        }
        const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
        const killedAfter = [
            /^STOP_TIMEOUT=(\d+)/m.exec(read("deploy.sh")),
            /stop_grace_period: (\d+)s/.exec(read("docker-compose.yml")),
        ];
        for (const found of killedAfter) expect(Number(found?.[1])).toBeGreaterThanOrEqual(25);
    });

    it("cuts a connection that never ends (live reload SSE) once the grace period is over, then exits 0", async () => {
        let streaming!: () => void;
        const opened = new Promise<void>((resolve) => {
            streaming = resolve;
        });
        const { server, port } = await startServer((_req, res) => {
            res.writeHead(200, { "Content-Type": "text/event-stream" });
            res.write("data: build-1\n\n", () => streaming()); // and never ends
        });
        const stream = get(port, "/__livereload");
        await opened;

        const exit = vi.fn();
        const log = vi.fn();
        createShutdown(server, { exit, log, graceMs: 500 })("SIGTERM");

        await new Promise((r) => setTimeout(r, 100));
        expect(exit).not.toHaveBeenCalled(); // still inside the grace period

        const answer = await stream;
        expect(answer).toMatchObject({ status: 200, body: "data: build-1\n\n", complete: false });
        await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0), EXIT_WAIT);
        expect(exit).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenLastCalledWith("[server] connections still open after 500 ms, closing them");
    });

    it("ignores a second signal while it is already stopping (one exit, one log line)", async () => {
        const slow = await startSlowServer();
        const inFlight = get(slow.port);
        await slow.arrived();
        const exit = vi.fn();
        const log = vi.fn();
        const shutdown = createShutdown(slow.server, { exit, log });

        shutdown("SIGTERM");
        shutdown("SIGINT"); // e.g. Ctrl+C while the request is still running
        slow.finishAll();
        await inFlight;

        await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0), EXIT_WAIT);
        expect(exit).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledWith("[server] SIGTERM received, shutting down...");
    });

    it("by default logs to the console and exits the process with code 0", async () => {
        const { server } = await startServer((_req, res) => res.end());
        const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
        const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

        createShutdown(server)("SIGTERM");

        await vi.waitFor(() => expect(exitSpy).toHaveBeenCalledWith(0), EXIT_WAIT);
        expect(logSpy).toHaveBeenCalledWith("[server] SIGTERM received, shutting down...");
    });
});
