// @vitest-environment node
import type http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { EXPIRED_ACCESS, TEST_CLIENT_ASSETS, VALID_ACCESS, testApp } from "../test/testApp";
import { SECURITY_HEADERS } from "./securityHeaders";
import { MAX_PAGE_PATH_LENGTH } from "./app";

// AD-27: every answer carries the security headers, set by the app itself.

const EXPECTED = {
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
    "x-frame-options": "DENY",
    "content-security-policy": "frame-ancestors 'none'",
    "permissions-policy": "geolocation=(), microphone=(), camera=()",
};

function expectSecurityHeaders(res: request.Response) {
    for (const [name, value] of Object.entries(EXPECTED)) {
        expect(res.headers[name], name).toBe(value);
    }
}

/** An HTML page: the same headers, with the framing rule inside its whole policy (AD-40, csp.test.ts). */
function expectPageSecurityHeaders(res: request.Response) {
    const { "content-security-policy": framing, ...others } = EXPECTED;
    for (const [name, value] of Object.entries(others)) expect(res.headers[name], name).toBe(value);
    const directives = res.headers["content-security-policy"]?.split("; ");
    expect(directives).toContain(framing);
    expect(directives?.length).toBeGreaterThan(1);
}

let backend: http.Server | undefined;
afterEach(() => {
    backend?.close();
    backend = undefined;
});

/** A fake backend on a real port: answers every request through `handler`. */
function startBackend(handler: express.RequestHandler): Promise<string> {
    const api = express();
    api.disable("x-powered-by");
    api.use(handler);
    return new Promise((resolve) => {
        const server = api.listen(0, "127.0.0.1", () => {
            backend = server;
            resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
        });
    });
}

describe("security headers (AD-27)", () => {
    it("are exactly the five headers the decision names", () => {
        expect(Object.fromEntries(Object.entries(SECURITY_HEADERS).map(([k, v]) => [k.toLowerCase(), v]))).toEqual(
            EXPECTED
        );
    });

    it.each([
        ["a public page (200)", "/", 200, undefined],
        ["the login page (200)", "/auth/login", 200, undefined],
        ["a signed-in page (no-store)", "/", 200, VALID_ACCESS],
        ["an unknown page (404)", "/no-such-page", 404, undefined],
    ])("are on %s, which forbids framing in its page policy", async (_label, path, status, cookie) => {
        const req = request(testApp()).get(path).set("Accept", "text/html");
        const res = await (cookie ? req.set("Cookie", cookie) : req);

        expect(res.status).toBe(status);
        expectPageSecurityHeaders(res);
    });

    it.each([
        ["the hashed bundle", TEST_CLIENT_ASSETS.js, 200, undefined],
        ["a missing hashed file (plain 404)", "/_app/bundle.gone.js", 404, undefined],
        ["the liveness probe", "/healthz", 200, undefined],
        ["the resume redirect (302)", "/api/auth/resume?next=/", 302, EXPIRED_ACCESS],
        ["an over-long page path (414)", `/${"x".repeat(MAX_PAGE_PATH_LENGTH)}`, 414, undefined],
    ])("are on %s", async (_label, path, status, cookie) => {
        const req = request(testApp()).get(path).set("Accept", "text/html");
        const res = await (cookie ? req.set("Cookie", cookie) : req);

        expect(res.status).toBe(status);
        expectSecurityHeaders(res);
    });

    it("are on an expired-session page navigation that is sent to resume (302)", async () => {
        const res = await request(testApp()).get("/about").set("Accept", "text/html").set("Cookie", EXPIRED_ACCESS);

        expect(res.status).toBe(302);
        expect(res.headers.location).toMatch(/^\/api\/auth\/resume/);
        expectSecurityHeaders(res);
    });

    it("are on a mock session endpoint answer, an error included", async () => {
        const res = await request(testApp()).post("/api/auth/login").send({ email: "x@y.z", password: "wrong" });

        expect(res.status).toBeGreaterThanOrEqual(400);
        expectSecurityHeaders(res);
    });

    it("are on a proxied /api answer whose backend sends none of them", async () => {
        const url = await startBackend((_req, res) => {
            res.status(200).json({ ok: true });
        });

        const res = await request(testApp({ mockAuth: false, apiBaseUrl: url })).get("/api/me");

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ ok: true });
        expectSecurityHeaders(res);
    });

    it("keep the backend's own value on a proxied /api answer that sets one, once, and fill in the rest", async () => {
        const url = await startBackend((_req, res) => {
            res.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
            res.status(200).json({ ok: true });
        });

        const res = await request(testApp({ mockAuth: false, apiBaseUrl: url })).get("/api/me");

        expect(res.headers["content-security-policy"]).toBe("default-src 'none'; frame-ancestors 'none'");
        for (const [name, value] of Object.entries(EXPECTED)) {
            if (name !== "content-security-policy") expect(res.headers[name], name).toBe(value);
        }
    });

    it("are on the proxy's own error answer when the backend is down", async () => {
        // Nothing listens on testApp's default apiBaseUrl (port 9).
        const res = await request(testApp({ mockAuth: false })).get("/api/me");

        expect(res.status).toBeGreaterThanOrEqual(500);
        expectSecurityHeaders(res);
    });

    it("are on the 404 for an /api request the allowlist refuses (AD-17)", async () => {
        const res = await request(testApp({ mockAuth: false })).get("/api/admin/users");

        expect(res.status).toBe(404);
        expect(res.headers["content-type"]).toContain("application/vnd.api+json");
        expectSecurityHeaders(res);
    });

    it("keep an answer Express gives by itself (POST to a page) unframeable, with the other headers on", async () => {
        const res = await request(testApp()).post("/about");

        expect(res.status).toBe(404);
        // Express's fallback replaces the CSP with its own `default-src 'none'` (pinned here so
        // an Express upgrade that changes it is noticed); X-Frame-Options still forbids framing.
        expect(res.headers["content-security-policy"]).toBe("default-src 'none'");
        for (const [name, value] of Object.entries(EXPECTED)) {
            if (name !== "content-security-policy") expect(res.headers[name], name).toBe(value);
        }
    });

    it("never announce the server software (no X-Powered-By)", async () => {
        const res = await request(testApp()).get("/");
        expect(res.headers["x-powered-by"]).toBeUndefined();
    });

    it("leave HSTS to whoever terminates TLS", async () => {
        const res = await request(testApp()).get("/");
        expect(res.headers["strict-transport-security"]).toBeUndefined();
    });
});
