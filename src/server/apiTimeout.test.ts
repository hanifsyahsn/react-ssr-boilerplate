// @vitest-environment node
import http from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testApp } from "../test/testApp";

// An endpoint of apiAllowlist.ts with a limit of its own (`timeoutMs`). None of ours has one, so two get one here.
const SLOW = "/api/me/sessions";
const QUICK = "/api/app-config";
vi.mock("./apiAllowlist", async (original) => {
    const real = await original<typeof import("./apiAllowlist")>();
    return {
        ...real,
        apiTimeoutOf: real.apiTimeouts([
            { method: "GET", path: "/api/me/sessions", timeoutMs: 10_000 },
            { method: "GET", path: "/api/app-config", timeoutMs: 80 },
        ]),
    };
});

describe("an endpoint with its own limit on the backend's silence", () => {
    let backend: http.Server;
    let apiBaseUrl: string;

    beforeEach(async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        backend = http.createServer((_req, res) => void setTimeout(() => res.end("done"), 400));
        await new Promise<void>((resolve) => backend.listen(0, "127.0.0.1", resolve));
        apiBaseUrl = `http://127.0.0.1:${(backend.address() as AddressInfo).port}`;
    });
    afterEach(() => {
        vi.restoreAllMocks();
        backend.closeAllConnections();
        backend.close();
    });

    it("gets its slow answer through, also with a query, while every other call keeps the short limit", async () => {
        const app = testApp({ mockAuth: false, apiBaseUrl, apiTimeoutMs: 80 });
        const [slow, other] = await Promise.all([
            request(app).get(`${SLOW}?page=2`).buffer(true),
            request(app).get("/api/me"),
        ]);
        expect([slow.status, slow.text]).toEqual([200, "done"]);
        expect(other.status).toBe(504);
    });

    it("is given up when its own limit is over, and the log names that limit", async () => {
        const app = testApp({ mockAuth: false, apiBaseUrl });
        expect((await request(app).get(QUICK)).status).toBe(504);
        expect(vi.mocked(console.error).mock.calls.join()).toContain("no answer within 80 ms");
    });
});
