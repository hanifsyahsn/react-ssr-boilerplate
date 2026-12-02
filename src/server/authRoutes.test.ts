// @vitest-environment node
import { describe, expect, it } from "vitest";
import request from "supertest";
import express from "express";
import cookieParser from "cookie-parser";
import { createAuthRouter, MOCK_LATENCY_MS } from "./authRoutes";
import { mockMe } from "./mockAuth";
import { EXPIRED_ACCESS, VALID_ACCESS, testApp } from "../test/testApp";

// The mock (MOCK_AUTH=true) must behave like the backend's session contract,
// so the app works the same with or without the real API.
const app = testApp();
const JSON_API = "application/vnd.api+json";
const credentials = (email: string, password: string) => ({ data: { type: "sessions", attributes: { email, password } } });
const VALID = credentials("demo@example.com", "password123");

function cookieMap(res: request.Response): Record<string, string> {
    const raw = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
    return Object.fromEntries(raw.map((c) => [c.split("=")[0], c]));
}

const login = () => request(app).post("/api/auth/login").set("Content-Type", JSON_API).send(JSON.stringify(VALID));

describe("mock POST /api/auth/login", () => {
    it("sets both session cookies like the backend: HttpOnly, Lax, living as long as the session", async () => {
        const res = await login();

        expect(res.status).toBe(200);
        const cookies = cookieMap(res);
        expect(cookies["app-access-token"]).toMatch(/HttpOnly/);
        expect(cookies["app-access-token"]).toMatch(/SameSite=Lax/);
        expect(cookies["app-access-token"]).toMatch(/Path=\//);
        expect(cookies["app-access-token"]).toMatch(/Max-Age=604800;/); // the cookie: 7 days, not the token's 15 min
        expect(cookies["app-refresh-token"]).toMatch(/Path=\/api\/auth/); // SSR page requests never see it
        expect(cookies["app-refresh-token"]).toMatch(/Max-Age=604800;/);
    });

    it("answers with the account as a JSON:API users resource", async () => {
        const res = await login();
        expect(res.body).toEqual({
            data: { type: "users", id: "1", attributes: { email: "demo@example.com", name: "Demo User", role: "user" } },
        });
    });

    it("accepts a plain application/json body too", async () => {
        const res = await request(app).post("/api/auth/login").send(VALID);
        expect(res.status).toBe(200);
    });

    it.each([
        ["wrong password", credentials("demo@example.com", "nope")],
        ["unknown email", credentials("x@y.z", "password123")],
        ["empty body", {}],
    ])("rejects %s with a 401 `unauthorized` and no cookies", async (_case, body) => {
        const res = await request(app).post("/api/auth/login").set("Content-Type", JSON_API).send(JSON.stringify(body));

        expect(res.status).toBe(401);
        expect(res.body.errors[0]).toMatchObject({ code: "unauthorized", detail: "The email or password is incorrect." });
        expect(res.headers["set-cookie"]).toBeUndefined();
    });
});

describe("mock POST /api/auth/refresh", () => {
    it("rotates both cookies when the refresh cookie is valid", async () => {
        const res = await request(app).post("/api/auth/refresh").set("Cookie", "app-refresh-token=mock-refresh.1");
        expect(res.status).toBe(200);
        expect(Object.keys(cookieMap(res)).sort()).toEqual(["app-access-token", "app-refresh-token"]);
    });

    it.each([
        ["no refresh cookie", ""],
        ["an unknown refresh token", "app-refresh-token=forged"],
    ])("answers %s with 401 `session_expired` and clears both cookies", async (_case, cookie) => {
        const res = await request(app).post("/api/auth/refresh").set("Cookie", cookie);

        expect(res.status).toBe(401);
        expect(res.body.errors[0].code).toBe("session_expired");
        const cookies = cookieMap(res);
        expect(cookies["app-access-token"]).toMatch(/Expires=Thu, 01 Jan 1970/);
        expect(cookies["app-refresh-token"]).toMatch(/Path=\/api\/auth.*Expires=Thu, 01 Jan 1970|Expires=Thu, 01 Jan 1970.*Path=\/api\/auth/);
    });
});

describe("mock GET /api/me", () => {
    it("returns the user while the access token is valid", async () => {
        const res = await request(app).get("/api/me").set("Cookie", VALID_ACCESS);
        expect(res.status).toBe(200);
        expect(res.body.data).toMatchObject({ type: "users", id: "1", attributes: { role: "user" } });
    });

    it("answers 401 `unauthorized` when the token inside the cookie has expired", async () => {
        const res = await request(app).get("/api/me").set("Cookie", EXPIRED_ACCESS);
        expect(res.status).toBe(401);
        expect(res.body.errors[0].code).toBe("unauthorized");
    });

    it("answers 401 `unauthorized` without a session", async () => {
        const res = await request(app).get("/api/me");
        expect(res.status).toBe(401);
        expect(res.body.errors[0].code).toBe("unauthorized");
    });

    it("rejects a forged token", () => {
        expect(mockMe("not-a-mock-token").status).toBe(401);
    });
});

describe("mock POST /api/auth/logout", () => {
    it("answers 204 and clears both session cookies", async () => {
        const res = await request(app).post("/api/auth/logout").set("Cookie", `${VALID_ACCESS}; app-refresh-token=mock-refresh.1`);
        expect(res.status).toBe(204);
        const cookies = cookieMap(res);
        expect(cookies["app-access-token"]).toMatch(/Expires=Thu, 01 Jan 1970/);
        expect(cookies["app-refresh-token"]).toMatch(/Expires=Thu, 01 Jan 1970/);
    });
});

describe("mock: full session flow", () => {
    it("login -> me -> refresh -> me -> logout -> me is rejected", async () => {
        const agent = request.agent(app);

        await agent.post("/api/auth/login").send(VALID).expect(200);
        await agent.get("/api/me").expect(200);
        await agent.post("/api/auth/refresh").expect(200); // the refresh cookie (path /api/auth) is sent here
        await agent.get("/api/me").expect(200);
        await agent.post("/api/auth/logout").expect(204);
        await agent.get("/api/me").expect(401);
    });
});

describe("mock latency", () => {
    it(`waits ${MOCK_LATENCY_MS}ms by default before answering, like a real network call`, async () => {
        const mini = express().use(cookieParser(), createAuthRouter());
        const started = performance.now();

        const res = await request(mini).post("/auth/logout");

        expect(res.status).toBe(204);
        expect(performance.now() - started).toBeGreaterThanOrEqual(MOCK_LATENCY_MS - 20);
    });
});
