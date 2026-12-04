// @vitest-environment node
import { describe, expect, it } from "vitest";
import request from "supertest";
import express from "express";
import cookieParser from "cookie-parser";
import { createAuthRouter, MOCK_LATENCY_MS } from "./authRoutes";
import { MOCK_LOGIN_CODE, mockMe } from "./mockAuth";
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

const verification = (challengeToken: unknown, code: unknown) => ({
    data: { type: "login-otp-verifications", attributes: { challenge_token: challengeToken, code } },
});
const resend = (challengeToken: unknown) => ({ data: { type: "login-otp-resends", attributes: { challenge_token: challengeToken } } });
const token = (res: request.Response): string => res.body.data.attributes.challenge_token;

/** The mock router alone with a clock the test moves. */
function clockedMock() {
    let time = Date.parse("2026-12-03T10:00:00Z");
    const app = express().use(cookieParser(), createAuthRouter(0, () => time));
    return {
        app,
        advance: (ms: number) => {
            time += ms;
        },
        login: () => request(app).post("/auth/login").send(VALID),
        verify: (t: unknown, code: unknown) => request(app).post("/auth/login-otp-verifications").send(verification(t, code)),
        resend: (t: unknown) => request(app).post("/auth/login-otp-resends").send(resend(t)),
    };
}

const login = () => request(app).post("/api/auth/login").set("Content-Type", JSON_API).send(JSON.stringify(VALID));

describe("mock POST /api/auth/login (step 1 of 2, AD-26)", () => {
    it("answers a right password with 202 + a login-challenges resource and sets no cookie yet", async () => {
        const res = await login();

        expect(res.status).toBe(202);
        expect(res.headers["set-cookie"]).toBeUndefined();
        expect(res.body.data.type).toBe("login-challenges");
        const attrs = res.body.data.attributes;
        expect(attrs.challenge_token).toEqual(expect.any(String));
        expect(attrs.email_masked).toBe("d***@example.com");
        expect(Date.parse(attrs.expires_at) - Date.now()).toBeGreaterThan(4 * 60 * 1000); // 5 minutes
        expect(Date.parse(attrs.resend_available_at)).toBeGreaterThan(Date.now());
        expect(attrs.resends_left).toBe(3);
    });

    it("accepts a plain application/json body too", async () => {
        const res = await request(app).post("/api/auth/login").send(VALID);
        expect(res.status).toBe(202);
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
    it("login -> code -> me -> refresh -> me -> logout -> me is rejected", async () => {
        const agent = request.agent(app);

        const step1 = await agent.post("/api/auth/login").send(VALID).expect(202);
        await agent.post("/api/auth/login-otp-verifications").send(verification(token(step1), MOCK_LOGIN_CODE)).expect(200);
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

describe("mock POST /api/auth/login-otp-verifications (step 2, AD-26)", () => {
    it("the right code sets both session cookies and answers with the account", async () => {
        const mock = clockedMock();
        const res = await mock.verify(token(await mock.login()), MOCK_LOGIN_CODE);

        expect(res.status).toBe(200);
        expect(res.body.data).toMatchObject({ type: "users", id: "1", attributes: { email: "demo@example.com" } });
        const cookies = cookieMap(res);
        expect(cookies["app-access-token"]).toMatch(/HttpOnly/);
        expect(cookies["app-access-token"]).toMatch(/SameSite=Lax/);
        expect(cookies["app-access-token"]).toMatch(/Path=\//);
        expect(cookies["app-access-token"]).toMatch(/Max-Age=604800;/); // the cookie: 7 days, not the token's 15 min
        expect(cookies["app-refresh-token"]).toMatch(/Path=\/api\/auth/); // SSR page requests never see it
    });

    it("a code works once: using it again is `invalid_challenge`", async () => {
        const mock = clockedMock();
        const t = token(await mock.login());
        await mock.verify(t, MOCK_LOGIN_CODE).expect(200);

        const again = await mock.verify(t, MOCK_LOGIN_CODE);

        expect(again.status).toBe(422);
        expect(again.body.errors[0].code).toBe("invalid_challenge");
    });

    it("a wrong code is 422 `wrong_code`, sets no cookie and leaves the challenge alive for another try", async () => {
        const mock = clockedMock();
        const t = token(await mock.login());

        const wrong = await mock.verify(t, "000000");

        expect(wrong.status).toBe(422);
        expect(wrong.body.errors[0]).toMatchObject({ code: "wrong_code", detail: "That code is incorrect." });
        expect(wrong.headers["set-cookie"]).toBeUndefined();
        await mock.verify(t, MOCK_LOGIN_CODE).expect(200);
    });

    it("the 5th wrong code ends the challenge (`invalid_challenge`), so even the right code no longer works", async () => {
        const mock = clockedMock();
        const t = token(await mock.login());
        for (let i = 0; i < 4; i++) {
            expect((await mock.verify(t, "000000")).body.errors[0].code).toBe("wrong_code");
        }

        const fifth = await mock.verify(t, "000000");

        expect(fifth.body.errors[0]).toMatchObject({ code: "invalid_challenge", detail: "Too many wrong codes. Please sign in again." });
        expect((await mock.verify(t, MOCK_LOGIN_CODE)).body.errors[0].code).toBe("invalid_challenge");
    });

    it("after 5 minutes the code has expired: `invalid_challenge`", async () => {
        const mock = clockedMock();
        const t = token(await mock.login());
        mock.advance(5 * 60 * 1000);

        const res = await mock.verify(t, MOCK_LOGIN_CODE);

        expect(res.status).toBe(422);
        expect(res.body.errors[0].code).toBe("invalid_challenge");
    });

    it("a newer login ends the earlier challenge: only the latest one works", async () => {
        const mock = clockedMock();
        const first = token(await mock.login());
        const second = token(await mock.login());

        expect((await mock.verify(first, MOCK_LOGIN_CODE)).body.errors[0].code).toBe("invalid_challenge");
        await mock.verify(second, MOCK_LOGIN_CODE).expect(200);
    });

    it.each([
        ["a code that isn't 6 digits", "12345"],
        ["a code with letters", "12a456"],
        ["a code sent as a number", 123456],
    ])("rejects %s with 422 `unprocessable_entity`", async (_case, code) => {
        const mock = clockedMock();
        const res = await mock.verify(token(await mock.login()), code);
        expect(res.status).toBe(422);
        expect(res.body.errors[0].code).toBe("unprocessable_entity");
    });

    it("rejects a missing challenge token with 422 `unprocessable_entity`", async () => {
        const res = await clockedMock().verify(undefined, MOCK_LOGIN_CODE);
        expect(res.body.errors[0].code).toBe("unprocessable_entity");
    });
});

describe("mock POST /api/auth/login-otp-resends (AD-26)", () => {
    it("before `resend_available_at` it answers 429 with a Retry-After of the seconds left", async () => {
        const mock = clockedMock();
        const t = token(await mock.login());
        mock.advance(20 * 1000);

        const res = await mock.resend(t);

        expect(res.status).toBe(429);
        expect(res.headers["retry-after"]).toBe("40");
        expect(res.body.errors[0].code).toBe("too_many_requests");
    });

    it("after 60 s it sends a new code: same token, one fewer resend, new expiry and resend times", async () => {
        const mock = clockedMock();
        const step1 = await mock.login();
        mock.advance(60 * 1000);

        const res = await mock.resend(token(step1));

        expect(res.status).toBe(200);
        const before = step1.body.data.attributes;
        const after = res.body.data.attributes;
        expect(after.challenge_token).toBe(before.challenge_token);
        expect(after.resends_left).toBe(2);
        expect(Date.parse(after.expires_at)).toBe(Date.parse(before.expires_at) + 60 * 1000);
        expect(Date.parse(after.resend_available_at)).toBe(Date.parse(before.resend_available_at) + 60 * 1000);
    });

    it("after 3 resends it answers 422 `resend_limit_reached`, and the last code still signs in", async () => {
        const mock = clockedMock();
        const t = token(await mock.login());
        for (let i = 0; i < 3; i++) {
            mock.advance(60 * 1000);
            await mock.resend(t).expect(200);
        }
        mock.advance(60 * 1000);

        const res = await mock.resend(t);

        expect(res.status).toBe(422);
        expect(res.body.errors[0].code).toBe("resend_limit_reached");
        await mock.verify(t, MOCK_LOGIN_CODE).expect(200);
    });

    it("rejects a missing challenge token with 422 `unprocessable_entity`", async () => {
        const res = await clockedMock().resend(undefined);
        expect(res.status).toBe(422);
        expect(res.body.errors[0].code).toBe("unprocessable_entity");
    });

    it("a new code doesn't reset the wrong-code count: 4 wrong before and 1 after the resend end the challenge", async () => {
        const mock = clockedMock();
        const t = token(await mock.login());
        for (let i = 0; i < 4; i++) await mock.verify(t, "000000");
        mock.advance(60 * 1000);
        await mock.resend(t).expect(200);

        const fifth = await mock.verify(t, "000000");

        expect(fifth.body.errors[0].code).toBe("invalid_challenge");
    });

    it("an unknown or expired challenge is 422 `invalid_challenge`", async () => {
        const mock = clockedMock();
        const t = token(await mock.login());
        expect((await mock.resend("forged")).body.errors[0].code).toBe("invalid_challenge");
        mock.advance(5 * 60 * 1000);
        expect((await mock.resend(t)).body.errors[0].code).toBe("invalid_challenge");
    });
});
