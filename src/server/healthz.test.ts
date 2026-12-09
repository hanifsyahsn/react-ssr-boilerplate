// @vitest-environment node
import { readFileSync } from "node:fs";
import type http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import pkg from "../../package.json";
import { EXPIRED_ACCESS, VALID_ACCESS, testApp } from "../test/testApp";

// AD-18: GET /healthz says only that the Node process answers, and which version it runs (AD-13).

/** The backend's /healthz shape (Go boilerplate API.md "Health"), with this app's package.json version. */
const UP = { jsonapi: { version: "1.1" }, meta: { status: "up", version: pkg.version }, links: { self: "/healthz" } };

/** The text deploy.sh waits for: its HEALTHY_META line, unquoted, with $VERSION filled in like bash does. */
function deployScriptExpects(version: string): string | undefined {
    const script = readFileSync(new URL("../../deploy.sh", import.meta.url), "utf8");
    const line = script
        .split("\n")
        .map((l) => l.trim())
        .find((l) => l.startsWith("HEALTHY_META="));
    return line
        ?.slice('HEALTHY_META="'.length, -1)
        .split('\\"')
        .join('"')
        .replace("$VERSION", version);
}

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
    it("answers 200 with status up and the package.json version, in the same shape as the backend's /healthz", async () => {
        const res = await request(testApp()).get("/healthz");

        expect(res.status).toBe(200);
        expect(res.headers["content-type"]).toMatch(/^application\/vnd\.api\+json/);
        expect(JSON.parse(res.text)).toEqual(UP);
    });

    it("contains the exact text deploy.sh waits for, so a deploy passes only when the new version answers", async () => {
        const expected = deployScriptExpects(pkg.version);

        const res = await request(testApp()).get("/healthz");

        expect(expected).toBe(`"meta":{"status":"up","version":"${pkg.version}"}`);
        expect(res.text).toContain(expected);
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

        expect(JSON.parse(res.text)).toEqual(UP);
        expect(api.hits()).toBe(0);
    });

    it("answers up while the backend is unreachable", async () => {
        // testApp's default apiBaseUrl is a port nothing listens on.
        const res = await request(testApp({ mockAuth: false })).get("/healthz");
        expect(res.status).toBe(200);
        expect(JSON.parse(res.text)).toEqual(UP);
    });

    it("never redirects a browser navigation with an expired session to the resume route", async () => {
        const res = await request(testApp())
            .get("/healthz")
            .set("Accept", "text/html")
            .set("Cookie", EXPIRED_ACCESS);

        expect(res.status).toBe(200);
        expect(res.headers.location).toBeUndefined();
        expect(JSON.parse(res.text)).toEqual(UP);
    });

    it("is not an HTML page: the SSR shell is never rendered for it", async () => {
        const res = await request(testApp()).get("/healthz");
        expect(res.text).not.toContain("<!DOCTYPE html>");
    });
});
