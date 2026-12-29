import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll } from "vitest";
import type { JsonApiErrorResponse } from "../types/jsonApi";
import { TEST_USER } from "./render";

// Fake backend for client-side tests, following the backend's session contract
// (its docs/API.md): JSON:API bodies, 401s with a `code`, `GET /api/me`, and the
// two-step login (AD-26): the right password answers 202 + a challenge, then
// TEST_LOGIN_CODE signs in.
export const API = "http://localhost:3000/api";

export const apiError = (status: number, code: string, detail = "", title = "Unauthorized") =>
    HttpResponse.json<JsonApiErrorResponse>({ errors: [{ status: String(status), code, title, detail }] }, { status });

export const userDocument = () => ({
    data: {
        type: "users",
        id: TEST_USER.id,
        attributes: { email: TEST_USER.email, name: TEST_USER.name, role: TEST_USER.role },
    },
});

export const meResponse = () => HttpResponse.json(userDocument());

export const TEST_CHALLENGE_TOKEN = "test-challenge-token";
export const TEST_LOGIN_CODE = "123456";

/** A `login-challenges` document; times are ms from now (expiry 5 min, resend 60 s, like the backend). */
export const challengeDocument = ({
    expiresInMs = 5 * 60 * 1000,
    resendInMs = 60 * 1000,
    resendsLeft = 3,
    token = TEST_CHALLENGE_TOKEN,
}: {
    expiresInMs?: number;
    resendInMs?: number;
    resendsLeft?: number;
    token?: string;
} = {}) => ({
    data: {
        type: "login-challenges",
        id: "c1",
        attributes: {
            challenge_token: token,
            email_masked: "d***@example.com",
            expires_at: new Date(Date.now() + expiresInMs).toISOString(),
            resend_available_at: new Date(Date.now() + resendInMs).toISOString(),
            resends_left: resendsLeft,
        },
    },
});

export const challengeResponse = (options?: Parameters<typeof challengeDocument>[0]) =>
    HttpResponse.json(challengeDocument(options), { status: 202 });

/** The reset link's token the fake backend accepts (any other is `invalid_token`). */
export const TEST_RESET_TOKEN = "test-reset-token";
export const RESET_LINK_SENT = "If an account exists for that email, we've sent a link to reset the password.";

/** The verification link's token the fake backend accepts (any other is `invalid_token`). */
export const TEST_VERIFY_TOKEN = "test-verify-token";

/** A 422 `invalid_token` as the backend sends it for an unknown, used or expired emailed link (reset, verify). */
export const invalidResetToken = () =>
    HttpResponse.json<JsonApiErrorResponse>(
        {
            errors: [
                {
                    status: "422",
                    code: "invalid_token",
                    title: "Unprocessable Entity",
                    detail: "This link is invalid or has expired. Ask for a new one.",
                    source: { pointer: "/data/attributes/token" },
                },
            ],
        },
        { status: 422 }
    );

/** A 422 with one error on `/data/attributes/<field>` (a validation error). */
export const fieldError = (field: string, detail: string) =>
    HttpResponse.json<JsonApiErrorResponse>(
        {
            errors: [
                {
                    status: "422",
                    code: "unprocessable_entity",
                    title: "Unprocessable Entity",
                    detail,
                    source: { pointer: `/data/attributes/${field}` },
                },
            ],
        },
        { status: 422 }
    );

/** The current password the fake backend's password change accepts. */
export const TEST_CURRENT_PASSWORD = "password123";

/** A 422 `wrong_password` on `/data/attributes/current_password`, as the backend's password change sends it. */
export const wrongPassword = () =>
    HttpResponse.json<JsonApiErrorResponse>(
        {
            errors: [
                {
                    status: "422",
                    code: "wrong_password",
                    title: "Unprocessable Entity",
                    detail: "The current password is incorrect.",
                    source: { pointer: "/data/attributes/current_password" },
                },
            ],
        },
        { status: 422 }
    );

/** The 202 of `POST /api/auth/register`: the same for a new and a taken email, and no account in it. */
export const registerAccepted = () =>
    HttpResponse.json(
        {
            jsonapi: { version: "1.1" },
            meta: { message: "Check your email: we've sent the next step to that address." },
            links: { self: "/api/auth/register" },
        },
        { status: 202 }
    );

/** A device of the fake backend's `GET /api/me/sessions` (the backend's `sessions` attributes). */
export interface TestDevice {
    id: string;
    user_agent: string;
    client_ip: string;
    trusted: boolean;
    created_at: string;
    last_used_at: string;
    expires_at: string | null;
    current: boolean;
}

/** This browser (Edge on Windows, untrusted) and another device (Safari on iPhone, trusted), most recent first. */
export const TEST_DEVICES: TestDevice[] = [
    {
        id: "11111111-1111-4111-8111-111111111111",
        user_agent:
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
        client_ip: "203.0.113.7",
        trusted: false,
        created_at: "2026-12-10T08:00:00Z",
        last_used_at: "2026-12-10T09:30:00Z",
        expires_at: "2026-12-17T08:00:00Z",
        current: true,
    },
    {
        id: "22222222-2222-4222-8222-222222222222",
        user_agent:
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
        client_ip: "198.51.100.24",
        trusted: true,
        created_at: "2026-12-01T07:00:00Z",
        last_used_at: "2026-12-09T20:15:00Z",
        expires_at: null,
        current: false,
    },
];

/** The 200 of `GET /api/me/sessions` for these devices, in the given order. */
export const devicesResponse = (devices: TestDevice[] = TEST_DEVICES) =>
    HttpResponse.json({
        jsonapi: { version: "1.1" },
        data: devices.map(({ id, ...attributes }) => ({ type: "sessions", id, attributes })),
        links: { self: "/api/me/sessions" },
    });

/** The 200 of `GET /api/app-config`; null = the backend doesn't send web push. */
export const appConfigResponse = (publicKey: string | null = null) =>
    HttpResponse.json({
        jsonapi: { version: "1.1" },
        data: { type: "app-configs", id: "current", attributes: { web_push_public_key: publicKey } },
        links: { self: "/api/app-config" },
    });

/** The 201 of `POST /api/me/push-subscriptions`. */
export const pushSubscriptionResponse = (id: string, endpoint: string) =>
    HttpResponse.json({ data: { type: "push-subscriptions", id, attributes: { endpoint } } }, { status: 201 });

export const defaultHandlers = [
    http.post(`${API}/auth/login`, async ({ request }) => {
        const body = (await request.json()) as { data?: { attributes?: { email?: string; password?: string } } };
        const { email, password } = body.data?.attributes ?? {};
        if (email === "demo@example.com" && password === "password123") {
            return challengeResponse();
        }
        return apiError(401, "unauthorized", "The email or password is incorrect.");
    }),
    http.post(`${API}/auth/login-otp-verifications`, async ({ request }) => {
        const body = (await request.json()) as { data?: { attributes?: { challenge_token?: string; code?: string } } };
        const { challenge_token: token, code } = body.data?.attributes ?? {};
        if (token !== TEST_CHALLENGE_TOKEN) {
            return apiError(
                422,
                "invalid_challenge",
                "This sign-in has expired. Please sign in again.",
                "Unprocessable Entity"
            );
        }
        if (code !== TEST_LOGIN_CODE) {
            return apiError(422, "wrong_code", "That code is incorrect.", "Unprocessable Entity");
        }
        return HttpResponse.json(userDocument());
    }),
    http.post(`${API}/auth/login-otp-resends`, () => HttpResponse.json(challengeDocument({ resendsLeft: 2 }))),
    http.get(`${API}/me`, () => meResponse()),
    http.post(`${API}/auth/refresh`, () => HttpResponse.json({ meta: {} })),
    http.post(`${API}/auth/logout`, () => new HttpResponse(null, { status: 204 })),
    // Forgot password: always 202 with the same message, whatever the email (the backend never tells).
    http.post(`${API}/auth/password-reset-requests`, () =>
        HttpResponse.json(
            { meta: { message: RESET_LINK_SENT }, links: { self: "/api/auth/password-reset-requests" } },
            { status: 202 }
        )
    ),
    http.post(`${API}/auth/register`, () => registerAccepted()),
    http.post(`${API}/auth/email-verifications`, async ({ request }) => {
        const body = (await request.json()) as { data?: { attributes?: { token?: string } } };
        if (body.data?.attributes?.token !== TEST_VERIFY_TOKEN) return invalidResetToken();
        return new HttpResponse(null, { status: 204 });
    }),
    // Change password: TEST_CURRENT_PASSWORD is right, anything else is wrong_password.
    http.post(`${API}/auth/password-changes`, async ({ request }) => {
        const body = (await request.json()) as { data?: { attributes?: { current_password?: string } } };
        if (body.data?.attributes?.current_password !== TEST_CURRENT_PASSWORD) return wrongPassword();
        return new HttpResponse(null, { status: 204 });
    }),
    http.get(`${API}/me/sessions`, () => devicesResponse()),
    http.delete(`${API}/me/sessions/:id`, () => new HttpResponse(null, { status: 204 })),
    http.get(`${API}/app-config`, () => appConfigResponse()),
    http.post(`${API}/auth/password-resets`, async ({ request }) => {
        const body = (await request.json()) as { data?: { attributes?: { token?: string } } };
        if (body.data?.attributes?.token !== TEST_RESET_TOKEN) return invalidResetToken();
        return new HttpResponse(null, { status: 204 });
    }),
];

export const server = setupServer(...defaultHandlers);

/** Call at the top level of a test file that talks to the API. */
export function setupMswServer() {
    beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
    afterEach(() => server.resetHandlers());
    afterAll(() => server.close());
}
