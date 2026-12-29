// @vitest-environment node
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import api, { API_TIMEOUT_MS } from "../service/api";
import { VALID_ACCESS, testApp } from "../test/testApp";
import { BACKEND_TIMEOUT_MS, createApiProxy } from "./apiProxy";
import { MAX_FAILURES_LOGGED_PER_MINUTE, logAsJson } from "./log";
import { registerRequestLog } from "./requestLog";

// What a visitor and the log get when the backend is down, hangs or breaks off.

const servers: http.Server[] = [];

function listen(server: http.Server): Promise<string> {
    servers.push(server);
    return new Promise((resolve) => {
        server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
    });
}
const startBackend = (handler: http.RequestListener) => listen(http.createServer(handler));

/** Nothing listens here. A fixed low port: one that was free a moment ago may be another test's server by now. */
const DEAD_BACKEND = "http://127.0.0.1:2";

const lines = (spy: ReturnType<typeof vi.spyOn>) =>
    spy.mock.calls.map((call: unknown[]) => JSON.parse(String(call[0])));

let info: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
    logAsJson(true);
    info = vi.spyOn(console, "info").mockImplementation(() => {});
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    error = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
    logAsJson(false);
    vi.restoreAllMocks();
    for (const server of servers.splice(0)) {
        server.closeAllConnections();
        server.close();
    }
});

describe("/api while the backend has a problem", () => {
    it("answers a JSON:API 502 when the backend is down, without naming its address", async () => {
        const res = await request(testApp({ mockAuth: false, apiBaseUrl: DEAD_BACKEND })).get("/api/me");

        expect(res.status).toBe(502);
        expect(res.headers["content-type"]).toBe("application/vnd.api+json");
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(JSON.parse(res.text)).toEqual({
            errors: [
                {
                    status: "502",
                    code: "bad_gateway",
                    title: "Bad Gateway",
                    detail: "The server is not responding. Please try again in a moment.",
                },
            ],
        });
        expect(res.text).not.toContain("127.0.0.1");
    });

    it("answers a JSON:API 504 when the backend takes the call and never answers", async () => {
        const apiBaseUrl = await startBackend(() => {});
        const res = await request(testApp({ mockAuth: false, apiBaseUrl, apiTimeoutMs: 80 })).get("/api/me");

        expect(res.status).toBe(504);
        expect(res.headers["content-type"]).toBe("application/vnd.api+json");
        expect(JSON.parse(res.text).errors[0]).toMatchObject({ status: "504", code: "gateway_timeout" });
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.headers["x-content-type-options"]).toBe("nosniff");
        expect(res.headers["x-request-id"]).toBeTruthy();
    });

    it("has the same limit for a call with `Expect: 100-continue`, which curl adds to a larger body", async () => {
        const apiBaseUrl = await startBackend(() => {});
        const site = await listen(http.createServer(testApp({ mockAuth: false, apiBaseUrl, apiTimeoutMs: 80 })));
        const status = await new Promise((resolve, reject) => {
            const call = http.request(
                `${site}/api/auth/login`,
                { method: "POST", headers: { Expect: "100-continue" } },
                (res) => {
                    res.resume();
                    resolve(res.statusCode);
                }
            );
            call.on("continue", () => call.end("{}")).on("error", reject);
        });
        expect(status).toBe(504);
    });

    it("doesn't cut off an upload that takes longer than the limit but keeps coming", async () => {
        const apiBaseUrl = await startBackend((req, res) => {
            let size = 0;
            req.on("data", (chunk) => {
                size += chunk.length;
            });
            req.on("end", () => res.end(String(size)));
        });
        const site = await listen(http.createServer(testApp({ mockAuth: false, apiBaseUrl, apiTimeoutMs: 200 })));
        const answer = await new Promise((resolve, reject) => {
            const call = http.request(`${site}/api/auth/login`, { method: "POST" }, (res) => {
                res.setEncoding("utf8").on("data", (text) => resolve(`${res.statusCode} ${text}`));
            });
            call.on("error", reject);
            let sent = 0;
            const timer = setInterval(() => {
                call.write("x");
                sent += 1;
                if (sent === 10) {
                    clearInterval(timer);
                    call.end();
                }
            }, 50);
            onTestFinished(() => clearInterval(timer));
        });
        expect(answer).toBe("200 10");
    });

    it("passes on the refusal of a body that is too big, and the browser's connection works on after the upload", async () => {
        // The Go backend's 413: it answers without reading on, says it is done, and closes a little later. (Node's own
        // server closes at once, and the network may then drop the answer on its way.)
        const refusal = '{"errors":[{"code":"request_too_large"}]}';
        const backend = net.createServer({ allowHalfOpen: true }, (socket) => {
            socket
                .on("error", () => {})
                .once("data", () => {
                    socket.pause();
                    socket.end(
                        `HTTP/1.1 413 Too Large\r\nContent-Length: ${refusal.length}\r\nConnection: close\r\n\r\n${refusal}`
                    );
                });
            onTestFinished(() => void socket.destroy());
        });
        await new Promise<void>((resolve) => backend.listen(0, "127.0.0.1", resolve));
        onTestFinished(() => void backend.close());
        const apiBaseUrl = `http://127.0.0.1:${(backend.address() as AddressInfo).port}`;
        const site = await listen(http.createServer(testApp({ mockAuth: false, apiBaseUrl })));
        // One raw connection, as a browser keeps it: the upload, and after it the next request.
        const browser = net.connect(Number(new URL(site).port), "127.0.0.1");
        onTestFinished(() => void browser.destroy());
        const closed = vi.fn();
        let received = "";
        browser.on("error", closed).on("close", closed);
        browser.setEncoding("utf8").on("data", (text) => {
            received += text;
        });
        const part = "x".repeat(200_000);
        browser.write(
            `POST /api/auth/login HTTP/1.1\r\nHost: localhost\r\nContent-Length: ${21 * part.length}\r\n\r\n${part}`
        );
        await vi.waitFor(() => expect(received).toMatch(/^HTTP\/1\.1 413 /));
        await vi.waitFor(() => expect(received).toContain(refusal));
        for (let i = 0; i < 20; i++) browser.write(part);
        browser.write("GET /healthz HTTP/1.1\r\nHost: localhost\r\n\r\n");
        await vi.waitFor(() => expect(received).toMatch(/HTTP\/1\.1 200 /), 5000);
        expect(closed).not.toHaveBeenCalled();
        expect(error).not.toHaveBeenCalled();
    });

    it("gives up the call to a silent backend too, so it doesn't pile up there", async () => {
        const closed = vi.fn();
        const apiBaseUrl = await startBackend((req) => {
            req.socket.on("close", closed);
        });
        await request(testApp({ mockAuth: false, apiBaseUrl, apiTimeoutMs: 80 })).get("/api/me");
        await vi.waitFor(() => expect(closed).toHaveBeenCalled());
    });

    it("lets an answer that has started stay quiet longer than the limit (a stream)", async () => {
        const apiBaseUrl = await startBackend((_req, res) => {
            res.write("first ");
            setTimeout(() => res.end("last"), 300);
        });
        const res = await request(testApp({ mockAuth: false, apiBaseUrl, apiTimeoutMs: 80 }))
            .get("/api/me")
            .buffer(true);
        expect(res.status).toBe(200);
        expect(res.text ?? String(res.body)).toBe("first last");
    });

    it.each([
        ["closes", "POST", (socket: net.Socket) => void socket.destroy()],
        ["resets", "GET", (socket: net.Socket) => void socket.resetAndDestroy()],
        ["resets, in the middle of an upload,", "POST", (socket: net.Socket) => void socket.resetAndDestroy()],
    ])(
        "breaks the answer off when the backend %s its connection half-way, instead of leaving the browser waiting",
        async (_how, method, end) => {
            let breakOff = () => {};
            const apiBaseUrl = await startBackend((req, res) => {
                breakOff = () => end(req.socket);
                res.writeHead(200, { "Content-Length": "1000" });
                res.write("half");
            });
            const site = await listen(http.createServer(testApp({ mockAuth: false, apiBaseUrl })));
            const path = method === "GET" ? "/api/me" : "/api/auth/login";
            const ended = await new Promise((resolve, reject) => {
                const call = http.request(site + path, { method }, (res) => {
                    res.on("data", () => breakOff());
                    res.on("error", (err) => resolve(err.message)).on("end", () =>
                        resolve("ended as if it were whole")
                    );
                });
                call.on("error", reject);
                if (method === "GET") call.end();
                else call.write("an upload that is still coming");
            });
            expect(ended).toBe("aborted");
            expect(lines(error)).toEqual([
                expect.objectContaining({ msg: "[api] backend broke off its answer", path, status: 200 }),
            ]);
        }
    );

    it("doesn't mix an answer of its own with the backend's headers when the backend breaks off right after them", async () => {
        let breakOff = () => {};
        const apiBaseUrl = await startBackend((req, res) => {
            breakOff = () => void req.socket.resetAndDestroy();
            res.writeHead(200, { "Content-Length": "1000", "Content-Encoding": "gzip" });
            res.flushHeaders();
        });
        const app = express();
        app.use((_req, res, next) => {
            const timer = setInterval(() => {
                if (!res.hasHeader("content-encoding")) return;
                clearInterval(timer);
                breakOff();
            }, 5);
            onTestFinished(() => clearInterval(timer));
            next();
        });
        app.use(createApiProxy({ apiBaseUrl, shouldForward: () => true }));
        await expect(request(app).get("/api/me")).rejects.toThrow("socket hang up");
        expect(lines(error)).toEqual([expect.objectContaining({ msg: "[api] backend broke off its answer" })]);
    });

    it("answers and logs once when the same call fails twice", async () => {
        // The library listens for errors on the request as well as on the call. A second one after the answer was never
        // seen with a real connection, but would end the whole server.
        const app = express();
        let failAgain = () => {};
        app.use((req, _res, next) => {
            failAgain = () => void req.emit("error", new Error("late"));
            next();
        });
        app.use(createApiProxy({ apiBaseUrl: DEAD_BACKEND, shouldForward: () => true }));
        const res = await request(app).get("/api/me");
        expect(res.status).toBe(502);
        expect(failAgain).not.toThrow();
        expect(lines(error)).toHaveLength(1);
    });

    it("doesn't blame the backend when the visitor leaves in the middle of its answer, and ends the call", async () => {
        const ended = vi.fn();
        const apiBaseUrl = await startBackend((_req, res) => {
            res.on("close", ended);
            res.write("the first part of a stream");
        });
        const site = await listen(http.createServer(testApp({ mockAuth: false, apiBaseUrl, isDev: false })));
        const call = http.get(`${site}/api/me`, (res) => {
            res.on("error", () => {}).once("data", () => call.destroy());
        });
        call.on("error", () => {});
        await vi.waitFor(() => expect(ended).toHaveBeenCalled());
        await vi.waitFor(() =>
            expect(lines(info).concat(lines(warn))).toEqual([
                expect.objectContaining({ msg: "request", cancelled: true }),
            ])
        );
        expect(error).not.toHaveBeenCalled();
    });

    it("passes the backend's own error on as it is, and doesn't call it unreachable", async () => {
        const apiBaseUrl = await startBackend((_req, res) => {
            res.writeHead(503, { "Content-Type": "application/vnd.api+json" });
            res.end('{"errors":[{"code":"maintenance"}]}');
        });
        const res = await request(testApp({ mockAuth: false, apiBaseUrl })).get("/api/me");
        expect(res.status).toBe(503);
        expect(res.text).toBe('{"errors":[{"code":"maintenance"}]}');
        expect(error).not.toHaveBeenCalled();
    });

    it("the browser waits longer than the server does, so it gets the server's answer and not a bare timeout", () => {
        expect(api.defaults.timeout).toBe(API_TIMEOUT_MS);
        expect(API_TIMEOUT_MS).toBeGreaterThan(BACKEND_TIMEOUT_MS);
    });
});

describe("the log while the backend has a problem", () => {
    it("says which call failed and why, with the request's id and without the query", async () => {
        const app = testApp({ mockAuth: false, apiBaseUrl: DEAD_BACKEND });
        const res = await request(app).get("/api/me?token=s3cret");

        expect(lines(error)).toEqual([
            {
                time: expect.stringMatching(/Z$/),
                level: "ERROR",
                msg: "[api] backend failed",
                request_id: res.headers["x-request-id"],
                method: "GET",
                path: "/api/me",
                status: 502,
                err: expect.stringContaining("ECONNREFUSED"),
                stack: expect.any(String),
            },
        ]);
        expect(String(error.mock.calls[0])).not.toContain("s3cret");
    });

    it.each([
        ["[api]", "/api/me", "[api] too many failures, the rest of this minute is not logged"],
        ["[ssr]", "/", "[ssr] too many failed session checks, the rest of this minute is not logged"],
        ["[resume]", "/api/auth/resume?next=/", "[resume] too many failures, the rest of this minute is not logged"],
    ])("stops after 60 %s lines in a minute and says so once", async (_area, url, last) => {
        const app = testApp({ mockAuth: false, apiBaseUrl: DEAD_BACKEND });
        for (let i = 0; i < MAX_FAILURES_LOGGED_PER_MINUTE + 3; i++)
            await request(app).get(url).set("Cookie", VALID_ACCESS);
        expect(MAX_FAILURES_LOGGED_PER_MINUTE).toBe(60);
        expect(error).toHaveBeenCalledTimes(60);
        expect(lines(warn).map(({ msg }: { msg: string }) => msg)).toEqual([last]);
    });

    it("ends the call when the visitor leaves before the answer, and doesn't blame the backend", async () => {
        const arrived = vi.fn();
        const left = vi.fn();
        const apiBaseUrl = await startBackend((req) => {
            arrived();
            req.socket.on("close", left);
        });
        const site = await listen(http.createServer(testApp({ mockAuth: false, apiBaseUrl })));
        const call = http.get(`${site}/api/me`).on("error", () => {});
        await vi.waitFor(() => expect(arrived).toHaveBeenCalled());
        call.destroy();
        await vi.waitFor(() => expect(left).toHaveBeenCalled());
        expect(error).not.toHaveBeenCalled();
    });

    it("never keeps a call going for a visitor who had left before it reached the backend", async () => {
        const left = vi.fn();
        const apiBaseUrl = await startBackend((req) => {
            req.socket.on("close", left);
        });
        const proxy = createApiProxy({ apiBaseUrl, shouldForward: () => true, timeoutMs: 60_000 });
        const app = express();
        app.use((req, res, next) => {
            res.once("close", () => proxy(req, res, next));
            call.destroy();
        });
        const site = await listen(http.createServer(app));
        const connections = vi.fn();
        servers[0].on("connection", (socket) => {
            connections();
            socket.on("close", left);
        });
        const call = http.get(`${site}/api/me`).on("error", () => {});
        await vi.waitFor(() => expect(connections).toHaveBeenCalled());
        await vi.waitFor(() => expect(left).toHaveBeenCalled());
        expect(error).not.toHaveBeenCalled();
    });

    it("tells when a page's session check fails: the page itself still looks fine", async () => {
        const app = testApp({ mockAuth: false, apiBaseUrl: DEAD_BACKEND });
        const res = await request(app).get("/").set("Cookie", VALID_ACCESS);

        expect(res.status).toBe(200);
        expect(lines(error)).toEqual([
            expect.objectContaining({
                msg: "[ssr] session check failed",
                request_id: res.headers["x-request-id"],
                cause: expect.stringContaining("ECONNREFUSED"),
            }),
        ]);
    });

    it.each([
        ["an error", 500, "{}"],
        ["an answer without a user in it", 200, '{"data":null}'],
    ])("names the status when the session check gets %s", async (_case, status, body) => {
        const apiBaseUrl = await startBackend((_req, res) => {
            res.writeHead(status).end(body);
        });
        await request(testApp({ mockAuth: false, apiBaseUrl }))
            .get("/")
            .set("Cookie", VALID_ACCESS);
        expect(lines(error)).toEqual([expect.objectContaining({ msg: "[ssr] session check failed", status })]);
    });

    it("stays silent for a session that simply ended", async () => {
        const apiBaseUrl = await startBackend((_req, res) => {
            res.writeHead(401).end('{"errors":[{"code":"session_ended"}]}');
        });
        await request(testApp({ mockAuth: false, apiBaseUrl }))
            .get("/")
            .set("Cookie", VALID_ACCESS);
        expect(error).not.toHaveBeenCalled();
    });

    it("tells when the server-side refresh gets an error from the backend", async () => {
        const apiBaseUrl = await startBackend((_req, res) => {
            res.writeHead(500).end("{}");
        });
        await request(testApp({ mockAuth: false, apiBaseUrl }))
            .get("/api/auth/resume?next=/")
            .set("Cookie", "app-refresh-token=r");
        expect(lines(error)).toEqual([expect.objectContaining({ msg: "[resume] refresh failed", status: 500 })]);
    });
});

describe("the request line in production", () => {
    const production = { isDev: false } as const;

    it.each([
        ["a page", "/about-us?token=s3cret", "/about-us", 404],
        ["the home page", "/", "/", 200],
        ["an /api call", "/api/me?x=s3cret", "/api/me", 401],
        ["a refused /api path", "/api/not-listed", "/api/not-listed", 404],
    ])("names %s, its status and how long it took, never its query", async (_case, url, path, status) => {
        const res = await request(testApp(production)).get(url);
        await vi.waitFor(() => expect(info).toHaveBeenCalled());

        expect(lines(info)).toEqual([
            {
                time: expect.stringMatching(/Z$/),
                level: "INFO",
                msg: "request",
                request_id: res.headers["x-request-id"],
                method: "GET",
                path,
                status,
                latency_ms: expect.any(Number),
            },
        ]);
        expect(String(info.mock.calls)).not.toContain("s3cret");
    });

    it("measures the time until the answer is out", async () => {
        const apiBaseUrl = await startBackend((_req, res) => {
            setTimeout(() => res.end("{}"), 120);
        });
        await request(testApp({ ...production, mockAuth: false, apiBaseUrl })).get("/api/me");
        await vi.waitFor(() => expect(info).toHaveBeenCalled());
        expect(lines(info)[0].latency_ms).toBeGreaterThanOrEqual(110);
    });

    it("is an error for a 5xx", async () => {
        await request(testApp({ ...production, mockAuth: false, apiBaseUrl: DEAD_BACKEND })).get("/api/me");
        await vi.waitFor(() =>
            expect(lines(error)).toContainEqual(expect.objectContaining({ msg: "request", status: 502 }))
        );
        expect(info).not.toHaveBeenCalled();
    });

    it("is marked cancelled when the visitor left before the answer", async () => {
        const arrived = vi.fn();
        const apiBaseUrl = await startBackend(arrived);
        const site = await listen(http.createServer(testApp({ ...production, mockAuth: false, apiBaseUrl })));
        const call = http.get(`${site}/api/me`).on("error", () => {});
        await vi.waitFor(() => expect(arrived).toHaveBeenCalled());
        call.destroy();
        await vi.waitFor(() =>
            expect(lines(warn)).toEqual([expect.objectContaining({ msg: "request", cancelled: true })])
        );
    });

    it("is written also for a visitor who had left before the app got to it", async () => {
        const early = express();
        early.use((_req, res, next) => {
            res.once("close", () => next());
            call.destroy();
        });
        registerRequestLog(early);
        const call = http.get(`${await listen(http.createServer(early))}/`).on("error", () => {});
        await vi.waitFor(() =>
            expect(lines(warn)).toEqual([expect.objectContaining({ msg: "request", cancelled: true })])
        );
    });

    it.each(["/healthz", "/_app/gone.js"])("leaves out %s, which would only be noise", async (url) => {
        await request(testApp(production)).get(url);
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(info).not.toHaveBeenCalled();
    });

    it("is not written in development", async () => {
        await request(testApp({ isDev: true })).get("/");
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(info).not.toHaveBeenCalled();
    });
});
