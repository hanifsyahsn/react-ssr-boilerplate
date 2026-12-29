// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import express from "express";
import cookieParser from "cookie-parser";
import { createAuthRouter, MOCK_LATENCY_MS } from "./authRoutes";
import {
    REGISTER_ACCEPTED_MESSAGE,
    INVALID_RESET_TOKEN,
    MAX_WRONG_CURRENT_PASSWORDS,
    TOO_MANY_WRONG_PASSWORDS,
    WRONG_CURRENT_PASSWORD,
    WRONG_CURRENT_WINDOW_MS,
    MOCK_LOGIN_CODE,
    RESERVED_EMAIL,
    RESET_LINK_SENT_MESSAGE,
    RESET_LINK_TTL_MS,
    VERIFY_LINK_TTL_MS,
    MOCK_CURRENT_SESSION_ID,
    SESSION_NOT_FOUND,
    SESSION_TTL_MS,
    ACCESS_TOKEN_TTL_MS,
    demoDevices,
    mockMe,
} from "./mockAuth";
import { EXPIRED_ACCESS, VALID_ACCESS, testApp } from "../test/testApp";

// The mock (MOCK_AUTH=true) must behave like the backend's session contract,
// so the app works the same with or without the real API.
const app = testApp();
const JSON_API = "application/vnd.api+json";
const credentials = (email: string, password: string) => ({
    data: { type: "sessions", attributes: { email, password } },
});
const VALID = credentials("demo@example.com", "password123");

function cookieMap(res: request.Response): Record<string, string> {
    const raw = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
    return Object.fromEntries(raw.map((c) => [c.split("=")[0], c]));
}

const verification = (challengeToken: unknown, code: unknown) => ({
    data: { type: "login-otp-verifications", attributes: { challenge_token: challengeToken, code } },
});
const resend = (challengeToken: unknown) => ({
    data: { type: "login-otp-resends", attributes: { challenge_token: challengeToken } },
});
const token = (res: request.Response): string => res.body.data.attributes.challenge_token;

/** The mock router alone with a clock the test moves. */
function clockedMock() {
    let time = Date.parse("2026-12-03T10:00:00Z");
    const app = express().use(
        cookieParser(),
        createAuthRouter(0, () => time)
    );
    return {
        app,
        advance: (ms: number) => {
            time += ms;
        },
        login: () => request(app).post("/auth/login").send(VALID),
        verify: (t: unknown, code: unknown) =>
            request(app).post("/auth/login-otp-verifications").send(verification(t, code)),
        resend: (t: unknown) => request(app).post("/auth/login-otp-resends").send(resend(t)),
    };
}

const login = () => request(app).post("/api/auth/login").set("Content-Type", JSON_API).send(JSON.stringify(VALID));

describe("mock answers", () => {
    it("carry the backend's JSON:API media type, errors included", async () => {
        const answers = [
            await login(),
            await request(app).get("/api/me").set("Cookie", VALID_ACCESS),
            await request(app).get("/api/me"),
        ];
        expect(answers.map((res) => res.status)).toEqual([202, 200, 401]);
        for (const res of answers) expect(res.headers["content-type"]).toContain(JSON_API);
    });
});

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
        expect(res.body.errors[0]).toMatchObject({
            code: "unauthorized",
            detail: "The email or password is incorrect.",
        });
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
        expect(cookies["app-refresh-token"]).toMatch(
            /Path=\/api\/auth.*Expires=Thu, 01 Jan 1970|Expires=Thu, 01 Jan 1970.*Path=\/api\/auth/
        );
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
        const res = await request(app)
            .post("/api/auth/logout")
            .set("Cookie", `${VALID_ACCESS}; app-refresh-token=mock-refresh.1`);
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
        await agent
            .post("/api/auth/login-otp-verifications")
            .send(verification(token(step1), MOCK_LOGIN_CODE))
            .expect(200);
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

        expect(fifth.body.errors[0]).toMatchObject({
            code: "invalid_challenge",
            detail: "Too many wrong codes. Please sign in again.",
        });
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

const resetRequest = (email: unknown) => ({ data: { type: "password-reset-requests", attributes: { email } } });
const reset = (token: unknown, password: unknown) => ({
    data: { type: "password-resets", attributes: { token, password } },
});

/** The clocked mock plus the reset calls; `requestLink` returns the token the mock printed (it has no email). */
function resettableMock() {
    const mock = clockedMock();
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    return {
        ...mock,
        forgot: (email: unknown) => request(mock.app).post("/auth/password-reset-requests").send(resetRequest(email)),
        reset: (t: unknown, password: unknown) =>
            request(mock.app).post("/auth/password-resets").send(reset(t, password)),
        loginWith: (password: string) =>
            request(mock.app).post("/auth/login").send(credentials("demo@example.com", password)),
        requestLink: async (): Promise<string> => {
            info.mockClear();
            await request(mock.app).post("/auth/password-reset-requests").send(resetRequest("demo@example.com"));
            const line = String(info.mock.lastCall?.[0] ?? "");
            return line.match(/token=(\S+)$/)?.[1] ?? "";
        },
        printed: () => info.mock.calls.map((call) => String(call[0])),
    };
}

describe("mock POST /api/auth/password-reset-requests (forgot password)", () => {
    it("answers 202 with the same message for the demo account and for an email with no account", async () => {
        const mock = resettableMock();

        const known = await mock.forgot("demo@example.com");
        const unknown = await mock.forgot("nobody@example.com");

        for (const res of [known, unknown]) {
            expect(res.status).toBe(202);
            expect(res.body.meta.message).toBe(RESET_LINK_SENT_MESSAGE);
        }
    });

    it("prints the reset link to the console for the demo account only (the mock has no email)", async () => {
        const mock = resettableMock();

        await mock.forgot("nobody@example.com");
        expect(mock.printed()).toEqual([]);

        await mock.forgot("demo@example.com");
        expect(mock.printed()).toEqual([
            expect.stringMatching(/^\[mock\] password reset link for demo@example.com: \/reset-password\?token=\S+$/),
        ]);
    });

    it("refuses a missing or malformed email with a 422 on the email field", async () => {
        const mock = resettableMock();

        const res = await mock.forgot("not-an-email");

        expect(res.status).toBe(422);
        expect(res.body.errors[0]).toMatchObject({
            code: "unprocessable_entity",
            source: { pointer: "/data/attributes/email" },
        });
    });
});

describe("mock POST /api/auth/password-resets (set a new password)", () => {
    it("sets the new password from the printed link: 204, then the new password logs in and the old one doesn't", async () => {
        const mock = resettableMock();
        const token = await mock.requestLink();

        const res = await mock.reset(token, "N3w-Passw0rd");

        expect(res.status).toBe(204);
        expect((await mock.loginWith("N3w-Passw0rd")).status).toBe(202);
        expect((await mock.loginWith("password123")).status).toBe(401);
    });

    it("lets a link work once: the second use is a 422 invalid_token with the backend's text", async () => {
        const mock = resettableMock();
        const token = await mock.requestLink();
        await mock.reset(token, "N3w-Passw0rd");

        const again = await mock.reset(token, "An0ther-Passw0rd"); // made up; gitleaks:allow

        expect(again.status).toBe(422);
        expect(again.body.errors[0]).toMatchObject({
            code: "invalid_token",
            detail: "This link is invalid or has expired. Ask for a new one.",
            source: { pointer: "/data/attributes/token" },
        });
    });

    it("refuses a link after 1 hour", async () => {
        const mock = resettableMock();
        const token = await mock.requestLink();

        mock.advance(RESET_LINK_TTL_MS);

        expect((await mock.reset(token, "N3w-Passw0rd")).body.errors[0].code).toBe("invalid_token");
    });

    it("refuses an earlier link once a newer one was asked for", async () => {
        const mock = resettableMock();
        const first = await mock.requestLink();
        const second = await mock.requestLink();

        expect((await mock.reset(first, "N3w-Passw0rd")).body.errors[0].code).toBe("invalid_token");
        expect((await mock.reset(second, "N3w-Passw0rd")).status).toBe(204);
    });

    it("refuses a password under 8 characters on the password field, and the link still works afterwards", async () => {
        const mock = resettableMock();
        const token = await mock.requestLink();

        const short = await mock.reset(token, "short");

        expect(short.status).toBe(422);
        expect(short.body.errors[0]).toMatchObject({
            code: "unprocessable_entity",
            detail: "Password must be at least 8 characters long.",
            source: { pointer: "/data/attributes/password" },
        });
        expect((await mock.reset(token, "N3w-Passw0rd")).status).toBe(204);
    });

    it("refuses a missing token on the token field", async () => {
        const mock = resettableMock();

        const res = await mock.reset("", "N3w-Passw0rd");

        expect(res.status).toBe(422);
        expect(res.body.errors[0].source.pointer).toBe("/data/attributes/token");
    });

    it("ends a pending login: its code no longer signs in after the reset", async () => {
        const mock = resettableMock();
        const challenge = token(await mock.login());
        const link = await mock.requestLink();

        await mock.reset(link, "N3w-Passw0rd");

        const verify = await mock.verify(challenge, MOCK_LOGIN_CODE);
        expect(verify.status).toBe(422);
        expect(verify.body.errors[0].code).toBe("invalid_challenge");
    });
});

const registration = (attributes: Record<string, unknown>) => ({ data: { type: "users", attributes } });
const JANE = { name: "Jane Doe", email: "jane@example.com", password: "Passw0rd!" };

/** The clocked mock plus register / verify; `register` returns the answer and the verification token it printed. */
function registeringMock() {
    const mock = clockedMock();
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    return {
        ...mock,
        register: async (attributes: Record<string, unknown> = JANE) => {
            info.mockClear();
            const res = await request(mock.app).post("/auth/register").send(registration(attributes));
            const line = String(info.mock.lastCall?.[0] ?? "");
            return { res, token: line.match(/token=(\S+)$/)?.[1] ?? "", printed: line };
        },
        verify: (t: unknown) =>
            request(mock.app)
                .post("/auth/email-verifications")
                .send({ data: { type: "email-verifications", attributes: { token: t } } }),
    };
}

describe("mock POST /api/auth/register (sign up)", () => {
    it("answers 202 with only the message, sets no cookie, and prints the verification link", async () => {
        const mock = registeringMock();

        const { res, token, printed } = await mock.register({
            ...JANE,
            name: "  Jane Doe ",
            email: " jane@example.com ",
        });

        expect(res.status).toBe(202);
        expect(res.headers["content-type"]).toContain("application/vnd.api+json");
        expect(res.body).toEqual({
            jsonapi: { version: "1.1" },
            meta: { message: REGISTER_ACCEPTED_MESSAGE },
            links: { self: "/api/auth/register" },
        });
        expect(res.headers["set-cookie"]).toBeUndefined();
        expect(printed).toMatch(/^\[mock\] email verification link for jane@example\.com: \/verify-email\?token=/);
        expect(token).toMatch(/^[\w-]{43}$/);
    });

    it("answers a taken email exactly like a new one, in any case (the demo one too)", async () => {
        const mock = registeringMock();
        const first = await mock.register();

        const again = await mock.register({ ...JANE, email: "JANE@example.com" });
        const demo = await mock.register({ ...JANE, email: "demo@example.com" });

        for (const taken of [again, demo]) {
            expect(taken.res.status).toBe(first.res.status);
            expect(taken.res.body).toEqual(first.res.body);
            expect(taken.res.headers["set-cookie"]).toBeUndefined();
        }
    });

    it("a taken email prints the 'already have an account' notice instead of a link, and the first link still works", async () => {
        const mock = registeringMock();
        const first = await mock.register();

        const again = await mock.register({ ...JANE, email: "JANE@example.com" });

        expect(again.printed).toBe(
            '[mock] "You already have an account" email for jane@example.com: sign in or use "Forgot password"'
        );
        expect(again.token).toBe("");
        expect((await mock.verify(first.token)).status).toBe(204);
    });

    it("refuses an address under .test with 422 on the email (kept for test accounts)", async () => {
        const { res } = await registeringMock().register({ ...JANE, email: "qa@example.test" });

        expect(res.status).toBe(422);
        expect(res.body.errors[0]).toMatchObject({
            detail: RESERVED_EMAIL,
            source: { pointer: "/data/attributes/email" },
        });
    });

    it("answers one 422 error per field that fails (blank name, bad email, short password)", async () => {
        const { res } = await registeringMock().register({ name: "  ", email: "nope", password: "short" });

        expect(res.status).toBe(422);
        expect(res.body.errors.map((e: { source: { pointer: string } }) => e.source.pointer)).toEqual([
            "/data/attributes/name",
            "/data/attributes/email",
            "/data/attributes/password",
        ]);
        expect(res.body.errors[0].detail).toBe("Name cannot be blank.");
        expect(res.body.errors[2].detail).toBe("Password must be at least 8 characters long.");
    });

    it("refuses a name over 255 characters and a missing password", async () => {
        const { res } = await registeringMock().register({ name: "x".repeat(256), email: "jane@example.com" });

        expect(res.body.errors.map((e: { detail: string }) => e.detail)).toEqual([
            "Name must be at most 255 characters long.",
            "Password cannot be blank.",
        ]);
    });

    it("the new account can't sign in on the mock: login knows only the demo account", async () => {
        const mock = registeringMock();
        await mock.register();

        const res = await request(mock.app).post("/auth/login").send(credentials(JANE.email, JANE.password));

        expect(res.status).toBe(401);
    });
});

describe("mock POST /api/auth/email-verifications (verify email)", () => {
    it("the printed link verifies once (204), then it is invalid_token with the backend's text", async () => {
        const mock = registeringMock();
        const { token } = await mock.register();

        const first = await mock.verify(token);
        const second = await mock.verify(token);

        expect(first.status).toBe(204);
        expect(second.status).toBe(422);
        expect(second.body.errors[0]).toMatchObject({
            code: "invalid_token",
            detail: INVALID_RESET_TOKEN,
            source: { pointer: "/data/attributes/token" },
        });
    });

    it("a link stops working after 24 hours", async () => {
        const mock = registeringMock();
        const { token } = await mock.register();

        mock.advance(VERIFY_LINK_TTL_MS);

        expect((await mock.verify(token)).body.errors[0].code).toBe("invalid_token");
    });

    it("an unknown token is invalid_token; a missing or over-64-character one is a 422 on the token", async () => {
        const mock = registeringMock();

        expect((await mock.verify("made-up")).body.errors[0].code).toBe("invalid_token");
        for (const bad of [undefined, "", "x".repeat(65)]) {
            const res = await mock.verify(bad);
            expect(res.status).toBe(422);
            expect(res.body.errors[0]).toMatchObject({
                code: "unprocessable_entity",
                source: { pointer: "/data/attributes/token" },
            });
        }
    });
});

const passwordChange = (current: unknown, password: unknown) => ({
    data: { type: "password-changes", attributes: { current_password: current, password } },
});

/** The clocked mock with a signed-in cookie valid at its clock, plus the change call. */
function changeableMock() {
    const mock = clockedMock();
    const cookie = `app-access-token=mock-access.${Date.parse("2026-12-04T10:00:00Z")}`;
    return {
        ...mock,
        change: (current: unknown, password: unknown, withCookie = true) => {
            const call = request(mock.app).post("/auth/password-changes");
            return (withCookie ? call.set("Cookie", cookie) : call).send(passwordChange(current, password));
        },
        loginWith: (password: string) =>
            request(mock.app).post("/auth/login").send(credentials("demo@example.com", password)),
    };
}

describe("mock POST /api/auth/password-changes (change password)", () => {
    it("needs a signed-in user: 401 unauthorized without the access cookie", async () => {
        const res = await changeableMock().change("password123", "N3w-Passw0rd", false);

        expect(res.status).toBe(401);
        expect(res.body.errors[0].code).toBe("unauthorized");
    });

    it("the right current password changes it (204): the new one signs in, the old one no longer does", async () => {
        const mock = changeableMock();

        expect((await mock.change("password123", "N3w-Passw0rd")).status).toBe(204);

        expect((await mock.loginWith("password123")).status).toBe(401);
        expect((await mock.loginWith("N3w-Passw0rd")).status).toBe(202);
    });

    it("a change ends the pending login: its code no longer signs in", async () => {
        const mock = changeableMock();
        const t = token(await mock.login());

        await mock.change("password123", "N3w-Passw0rd");

        expect((await mock.verify(t, MOCK_LOGIN_CODE)).body.errors[0].code).toBe("invalid_challenge");
    });

    it("a wrong current password is 422 wrong_password on current_password, and nothing changes", async () => {
        const mock = changeableMock();

        const res = await mock.change("nope", "N3w-Passw0rd");

        expect(res.status).toBe(422);
        expect(res.body.errors[0]).toMatchObject({
            code: "wrong_password",
            detail: WRONG_CURRENT_PASSWORD,
            source: { pointer: "/data/attributes/current_password" },
        });
        expect((await mock.loginWith("password123")).status).toBe(202);
    });

    it("after 5 wrong current passwords even the right one is a 429 with Retry-After, until the 15 minutes pass", async () => {
        const mock = changeableMock();
        for (let i = 0; i < MAX_WRONG_CURRENT_PASSWORDS; i += 1) await mock.change("nope", "N3w-Passw0rd");

        const blocked = await mock.change("password123", "N3w-Passw0rd");
        expect(blocked.status).toBe(429);
        expect(blocked.headers["retry-after"]).toBe(String(WRONG_CURRENT_WINDOW_MS / 1000));
        expect(blocked.body.errors[0].detail).toBe(TOO_MANY_WRONG_PASSWORDS);

        mock.advance(WRONG_CURRENT_WINDOW_MS);
        expect((await mock.change("password123", "N3w-Passw0rd")).status).toBe(204);
    });

    it("the right current password refills the budget of wrong ones", async () => {
        const mock = changeableMock();
        for (let i = 0; i < MAX_WRONG_CURRENT_PASSWORDS - 1; i += 1) await mock.change("nope", "N3w-Passw0rd");
        await mock.change("password123", "Second-Passw0rd"); // made up; gitleaks:allow

        for (let i = 0; i < MAX_WRONG_CURRENT_PASSWORDS - 1; i += 1) await mock.change("nope", "Third-Passw0rd");

        expect((await mock.change("Second-Passw0rd", "Third-Passw0rd")).status).toBe(204);
    });

    it("answers one 422 per field: current password required, new password labelled New password", async () => {
        const mock = changeableMock();

        const missing = await mock.change("", undefined);
        const short = await mock.change("password123", "short");

        expect(missing.body.errors.map((e: { detail: string }) => e.detail)).toEqual([
            "Current password is required.",
            "New password is required.",
        ]);
        expect(short.body.errors[0]).toMatchObject({
            detail: "New password must be at least 8 characters long.",
            source: { pointer: "/data/attributes/password" },
        });
    });
});

const PHONE_UA =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const THIS_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";

/** The clocked mock with the device list calls, as a browser signed in 5 minutes ago. */
function devicesMock() {
    const mock = clockedMock();
    const accessExpiry = Date.parse("2026-12-03T10:10:00Z"); // issued 09:55, the clock says 10:00
    const cookie = `app-access-token=mock-access.${accessExpiry}`;
    const authed = <T extends request.Test>(call: T, withCookie: boolean) =>
        withCookie ? call.set("Cookie", cookie) : call;
    return {
        ...mock,
        issuedAt: accessExpiry - ACCESS_TOKEN_TTL_MS,
        list: (withCookie = true) =>
            authed(request(mock.app).get("/me/sessions").set("User-Agent", THIS_UA), withCookie),
        signOut: (id: string, withCookie = true) => authed(request(mock.app).delete(`/me/sessions/${id}`), withCookie),
        change: () =>
            request(mock.app)
                .post("/auth/password-changes")
                .set("Cookie", cookie)
                .send(passwordChange("password123", "N3w-Passw0rd")),
    };
}

const ids = (res: request.Response) => res.body.data.map((s: { id: string }) => s.id);
const [DEMO_PHONE, DEMO_LAPTOP] = demoDevices();

describe("mock GET /api/me/sessions (signed-in devices)", () => {
    it("needs a signed-in user: 401 unauthorized without the access cookie", async () => {
        const res = await devicesMock().list(false);

        expect(res.status).toBe(401);
        expect(res.body.errors[0].code).toBe("unauthorized");
    });

    it("lists this browser as the current, untrusted session, from its own request", async () => {
        const mock = devicesMock();
        const res = await mock.list();

        expect(res.status).toBe(200);
        expect(res.body.links).toEqual({ self: "/api/me/sessions" });
        const current = res.body.data.find((s: { id: string }) => s.id === MOCK_CURRENT_SESSION_ID);
        expect(current).toEqual({
            type: "sessions",
            id: MOCK_CURRENT_SESSION_ID,
            attributes: {
                user_agent: THIS_UA,
                client_ip: expect.any(String),
                trusted: false,
                created_at: new Date(mock.issuedAt).toISOString(),
                last_used_at: new Date(mock.issuedAt).toISOString(),
                expires_at: new Date(mock.issuedAt + SESSION_TTL_MS).toISOString(),
                current: true,
            },
        });
    });

    it("lists two other demo devices, a trusted one without an end, most recently used first", async () => {
        const res = await devicesMock().list();

        expect(ids(res)).toEqual([MOCK_CURRENT_SESSION_ID, DEMO_PHONE.id, DEMO_LAPTOP.id]);
        const phone = res.body.data[1].attributes;
        expect(phone).toMatchObject({ user_agent: PHONE_UA, trusted: true, expires_at: null, current: false });
        const times = res.body.data.map((s: { attributes: { last_used_at: string } }) => s.attributes.last_used_at);
        expect([...times].sort().reverse()).toEqual(times);
    });
});

describe("mock DELETE /api/me/sessions/:id (sign a device out)", () => {
    it("needs a signed-in user: 401 unauthorized without the access cookie, and the device stays", async () => {
        const mock = devicesMock();

        expect((await mock.signOut(DEMO_PHONE.id, false)).status).toBe(401);
        expect(ids(await mock.list())).toContain(DEMO_PHONE.id);
    });

    it("signs another device out (204): it is gone from the list, and a second sign-out is a 404 not_found", async () => {
        const mock = devicesMock();

        expect((await mock.signOut(DEMO_PHONE.id)).status).toBe(204);
        expect(ids(await mock.list())).toEqual([MOCK_CURRENT_SESSION_ID, DEMO_LAPTOP.id]);

        const again = await mock.signOut(DEMO_PHONE.id);
        expect(again.status).toBe(404);
        expect(again.body.errors[0]).toMatchObject({ code: "not_found", detail: SESSION_NOT_FOUND });
    });

    it("answers an unknown id with 404 not_found", async () => {
        const res = await devicesMock().signOut("not-a-session");

        expect(res.status).toBe(404);
        expect(res.body.errors[0].code).toBe("not_found");
    });

    it("signing out this browser's own session is a logout: 204 and both cookies cleared", async () => {
        const res = await devicesMock().signOut(MOCK_CURRENT_SESSION_ID);

        expect(res.status).toBe(204);
        const cleared = cookieMap(res);
        expect(cleared["app-access-token"]).toMatch(/Expires=Thu, 01 Jan 1970/);
        expect(cleared["app-refresh-token"]).toMatch(/Expires=Thu, 01 Jan 1970/);
    });

    it("a password change signs every other device out", async () => {
        const mock = devicesMock();

        expect((await mock.change()).status).toBe(204);

        expect(ids(await mock.list())).toEqual([MOCK_CURRENT_SESSION_ID]);
    });
});

describe("mock device list after a password reset", () => {
    it("a reset signs every other device out", async () => {
        const mock = resettableMock();
        const t = await mock.requestLink();
        expect((await mock.reset(t, "N3w-Passw0rd")).status).toBe(204);

        const res = await request(mock.app)
            .get("/me/sessions")
            .set("Cookie", `app-access-token=mock-access.${Date.parse("2026-12-03T10:10:00Z")}`);
        expect(ids(res)).toEqual([MOCK_CURRENT_SESSION_ID]);
    });
});

describe("mock device list through the app (MOCK_AUTH=true)", () => {
    it("answers GET /api/me/sessions for a signed-in browser", async () => {
        const res = await request(app).get("/api/me/sessions").set("Cookie", VALID_ACCESS);

        expect(res.status).toBe(200);
        expect(ids(res)).toHaveLength(3);
    });
});

describe("mock 'Remember this device' (trust_device)", () => {
    /** Signs in through both login steps; returns the Set-Cookie pairs of the verified code. */
    async function signIn(attributes: Record<string, unknown>) {
        const mock = clockedMock();
        const login = await request(mock.app)
            .post("/auth/login")
            .send({
                data: {
                    type: "sessions",
                    attributes: { email: "demo@example.com", password: "password123", ...attributes },
                },
            });
        const verified = await mock.verify(token(login), MOCK_LOGIN_CODE);
        const cookies = cookieMap(verified);
        const pair = (name: string) => cookies[name].split(";")[0];
        return { mock, access: pair("app-access-token"), refresh: pair("app-refresh-token") };
    }

    const thisDevice = async (app: express.Express, access: string) => {
        const res = await request(app).get("/me/sessions").set("Cookie", access);
        return res.body.data.find((s: { current: boolean; attributes: { current: boolean } }) => s.attributes.current)
            .attributes;
    };

    it("a login with trust_device true lists this browser as remembered: trusted, no end", async () => {
        const { mock, access } = await signIn({ trust_device: true });

        expect(await thisDevice(mock.app, access)).toMatchObject({ trusted: true, expires_at: null });
    });

    it("a login without it lists this browser as untrusted, ending 7 days after sign-in", async () => {
        const { mock, access } = await signIn({});

        const device = await thisDevice(mock.app, access);
        expect(device.trusted).toBe(false);
        expect(device.expires_at).toBe(new Date(Date.parse(device.created_at) + SESSION_TTL_MS).toISOString());
    });

    it('only a boolean true remembers the device (the string "true" doesn\'t)', async () => {
        const { mock, access } = await signIn({ trust_device: "true" });

        expect((await thisDevice(mock.app, access)).trusted).toBe(false);
    });

    it("a refresh keeps the choice, both ways", async () => {
        for (const trusted of [true, false]) {
            const { mock, refresh } = await signIn(trusted ? { trust_device: true } : {});
            const refreshed = await request(mock.app).post("/auth/refresh").set("Cookie", refresh);

            const access = cookieMap(refreshed)["app-access-token"].split(";")[0];
            expect(mockMe(access.slice(access.indexOf("=") + 1)).status).toBe(200);
            expect((await thisDevice(mock.app, access)).trusted).toBe(trusted);
        }
    });
});
