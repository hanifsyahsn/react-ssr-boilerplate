// @vitest-environment node
import type http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { EXPIRED_ACCESS, VALID_ACCESS, testApp } from "../test/testApp";

// AD-18: GET /healthz says only that the Node process answers.

let backend: http.Server | undefined;
afterEach(() => {
    backend?.close();
    backend = undefined;
});

/** A fake backend that counts every request it gets. */
function startCountingBackend(): Promise<{ url: string; hits: () => number }> {
    let count = 0;
    const api = express();
    api.use((_req, res) => {
        count += 1;
        res.status(500).end();
    });
    return new Promise((resolve) => {
        const server = api.listen(0, "127.0.0.1", () => {
            backend = server;
            resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, hits: () => count });
        });
    });
}

describe("GET /healthz (liveness)", () => {
    it("answers 200 with the plain text ok", async () => {
        const res = await request(testApp()).get("/healthz");

        expect(res.status).toBe(200);
        expect(res.headers["content-type"]).toMatch(/^text\/plain/);
        expect(res.text).toBe("ok");
    });

    it("is never stored by a browser or a proxy cache", async () => {
        const res = await request(testApp()).get("/healthz");
        expect(res.headers["cache-control"]).toBe("no-store");
    });

    it("answers HEAD too, for monitors that only check the status", async () => {
        const res = await request(testApp()).head("/healthz");
        expect(res.status).toBe(200);
    });

    it("never calls the backend, even with a session cookie, so a backend outage doesn't mark the FE down", async () => {
        const api = await startCountingBackend();
        const app = testApp({ mockAuth: false, apiBaseUrl: api.url });

        const res = await request(app).get("/healthz").set("Cookie", VALID_ACCESS);

        expect(res.status).toBe(200);
        expect(res.text).toBe("ok");
        expect(api.hits()).toBe(0);
    });

    it("answers ok while the backend is unreachable", async () => {
        // testApp's default apiBaseUrl is a port nothing listens on.
        const res = await request(testApp({ mockAuth: false })).get("/healthz");
        expect(res.status).toBe(200);
    });

    it("never redirects a browser navigation with an expired session to the resume route", async () => {
        const res = await request(testApp())
            .get("/healthz")
            .set("Accept", "text/html")
            .set("Cookie", EXPIRED_ACCESS);

        expect(res.status).toBe(200);
        expect(res.headers.location).toBeUndefined();
        expect(res.text).toBe("ok");
    });

    it("is not an HTML page: the SSR shell is never rendered for it", async () => {
        const res = await request(testApp()).get("/healthz");
        expect(res.text).not.toContain("<!DOCTYPE html>");
    });
});
