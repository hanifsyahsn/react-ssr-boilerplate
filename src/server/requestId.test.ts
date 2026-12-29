// @vitest-environment node
import http from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXPIRED_ACCESS, testApp } from "../test/testApp";
import { log, logAsJson } from "./log";
import { RESUME_PATH } from "./resumeSession";

// AD-43: one id per request, on the answer, in our log and at the backend.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("X-Request-ID (AD-43)", () => {
    it.each(["/", "/no-such-page", "/healthz", "/_app/gone.js", "/api/me", "/api/not-listed"])(
        "is on the answer of %s",
        async (url) => {
            const res = await request(testApp()).get(url);
            expect(res.headers["x-request-id"]).toMatch(UUID);
        }
    );

    it("is another one for every request", async () => {
        const app = testApp();
        const ids = await Promise.all(
            [1, 2, 3].map(async () => (await request(app).get("/healthz")).headers["x-request-id"])
        );
        expect(new Set(ids).size).toBe(3);
    });

    it("keeps a well-formed id sent by the proxy in front", async () => {
        const res = await request(testApp()).get("/").set("X-Request-ID", "nginx-7f:3.a_b");
        expect(res.headers["x-request-id"]).toBe("nginx-7f:3.a_b");
    });

    it.each([
        ["with a space", "a b"],
        ["with quotes and braces, to forge a log line", '"},{"level":"ERROR"'],
        ["longer than 128 characters", "a".repeat(129)],
        ["that is empty", ""],
    ])("replaces an id %s", async (_case, sent) => {
        const res = await request(testApp()).get("/").set("X-Request-ID", sent);
        expect(res.headers["x-request-id"]).toMatch(UUID);
    });

    describe("at the backend", () => {
        let backend: http.Server;
        let seen: Record<string, string | string[] | undefined>;
        let apiBaseUrl: string;

        beforeEach(async () => {
            seen = {};
            backend = http.createServer((req, res) => {
                seen[String(req.url)] = req.headers["x-request-id"];
                res.writeHead(req.url === "/api/auth/refresh" ? 200 : 401, {
                    "Content-Type": "application/vnd.api+json",
                });
                res.end(JSON.stringify({ errors: [{ code: "session_expired" }] }));
            });
            await new Promise<void>((resolve) => backend.listen(0, resolve));
            apiBaseUrl = `http://127.0.0.1:${(backend.address() as AddressInfo).port}`;
        });
        afterEach(() => new Promise((resolve) => backend.close(resolve)));

        it("is the same as on our answer: for a browser's /api call, a page's session check and the server-side refresh", async () => {
            const app = testApp({ mockAuth: false, apiBaseUrl });
            const cookie = `${EXPIRED_ACCESS}; app-refresh-token=r`;
            const api = await request(app).get("/api/me/sessions").set("Cookie", cookie);
            const page = await request(app).get("/").set("Cookie", cookie);
            const resume = await request(app).get(`${RESUME_PATH}?next=/`).set("Cookie", cookie);

            for (const res of [api, page, resume]) expect(res.headers["x-request-id"]).toMatch(UUID);
            expect(seen).toEqual({
                "/api/me/sessions": api.headers["x-request-id"],
                "/api/me": page.headers["x-request-id"],
                "/api/auth/refresh": resume.headers["x-request-id"],
            });
        });
    });
});

describe("log lines in production (AD-43)", () => {
    let error: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        logAsJson(true);
        error = vi.spyOn(console, "error").mockImplementation(() => {});
    });
    afterEach(() => logAsJson(false));

    it("are one JSON object each, with the request's id and why a call failed, the stack included", async () => {
        const res = await request(testApp({ mockAuth: false })) // nothing listens on the default backend
            .get(`${RESUME_PATH}?next=/secret-page`)
            .set("Cookie", "app-refresh-token=r3fresh");
        expect(res.status).toBe(302);

        expect(error).toHaveBeenCalledTimes(1);
        const call = error.mock.calls[0] as unknown[];
        expect(call).toHaveLength(1);
        expect(call[0]).not.toContain("\n");
        expect(JSON.parse(String(call[0]))).toEqual({
            time: expect.stringMatching(/Z$/),
            level: "ERROR",
            msg: "[resume] refresh failed",
            request_id: res.headers["x-request-id"],
            err: "TypeError: fetch failed",
            cause: expect.stringMatching(/ECONNREFUSED|bad port/),
            stack: expect.stringContaining("TypeError: fetch failed"),
        });
        expect(call[0]).not.toContain("r3fresh");
        expect(call[0]).not.toContain("secret-page");
    });

    it("say what was thrown even when it wasn't an error", () => {
        log("ERROR", "[x] failed", {}, "just text");
        expect(JSON.parse(String(error.mock.calls[0]?.[0]))).toMatchObject({ msg: "[x] failed", err: "just text" });
    });
});
