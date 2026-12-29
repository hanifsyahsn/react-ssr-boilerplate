import { describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import {
    RESET_LINK_SENT,
    changePassword,
    fetchMe,
    listDeviceSessions,
    login,
    logout,
    register,
    requestPasswordReset,
    resendLoginCode,
    resetPassword,
    signOutDevice,
    verifyEmail,
    verifyLoginCode,
} from "./authApi";
import { JsonApiError, NetworkError } from "./jsonApi";
import {
    API,
    TEST_CHALLENGE_TOKEN,
    TEST_LOGIN_CODE,
    TEST_RESET_TOKEN,
    TEST_CURRENT_PASSWORD,
    TEST_DEVICES,
    TEST_VERIFY_TOKEN,
    apiError,
    challengeDocument,
    fieldError,
    registerAccepted,
    server,
    setupMswServer,
    userDocument,
} from "../test/mswServer";
import { TEST_USER } from "../test/render";

setupMswServer();

describe("authApi.login", () => {
    it("posts the credentials as a JSON:API sessions document; a 200 (backend without the email code) signs in at once", async () => {
        let body: unknown;
        server.use(
            http.post(`${API}/auth/login`, async ({ request }) => {
                body = await request.json();
                return HttpResponse.json(userDocument());
            })
        );

        await expect(login({ email: "a@b.c", password: "pw" })).resolves.toEqual({ kind: "signedIn", user: TEST_USER });
        expect(body).toEqual({ data: { type: "sessions", attributes: { email: "a@b.c", password: "pw" } } });
    });

    it("asks to remember the device (trust_device true) only when the user chose it, else leaves it out", async () => {
        const bodies: unknown[] = [];
        server.use(
            http.post(`${API}/auth/login`, async ({ request }) => {
                bodies.push(((await request.json()) as { data: { attributes: unknown } }).data.attributes);
                return HttpResponse.json(userDocument());
            })
        );

        await login({ email: "a@b.c", password: "pw", trustDevice: true });
        await login({ email: "a@b.c", password: "pw", trustDevice: false });

        expect(bodies).toEqual([
            { email: "a@b.c", password: "pw", trust_device: true },
            { email: "a@b.c", password: "pw" },
        ]);
    });

    it("a 202 login-challenges answer means a code was emailed: returns the challenge with times as epoch ms", async () => {
        const doc = challengeDocument({ resendsLeft: 3 });
        server.use(http.post(`${API}/auth/login`, () => HttpResponse.json(doc, { status: 202 })));

        const result = await login({ email: "demo@example.com", password: "password123" });

        expect(result).toEqual({
            kind: "challenge",
            challenge: {
                token: TEST_CHALLENGE_TOKEN,
                emailMasked: "d***@example.com",
                expiresAt: Date.parse(doc.data.attributes.expires_at),
                resendAvailableAt: Date.parse(doc.data.attributes.resend_available_at),
                resendsLeft: 3,
            },
        });
    });

    it("a 429 carries the backend's code and its Retry-After seconds", async () => {
        server.use(
            http.post(`${API}/auth/login`, () =>
                HttpResponse.json(
                    {
                        errors: [
                            {
                                status: "429",
                                code: "too_many_requests",
                                title: "Too Many Requests",
                                detail: "Too many wrong attempts.",
                            },
                        ],
                    },
                    { status: 429, headers: { "Retry-After": "120" } }
                )
            )
        );

        const err = await login({ email: "a", password: "b" }).catch((e) => e);

        expect(err).toBeInstanceOf(JsonApiError);
        expect(err).toMatchObject({
            message: "Too many wrong attempts.",
            code: "too_many_requests",
            retryAfterSeconds: 120,
        });
    });

    it("ignores a Retry-After that isn't a positive number of seconds", async () => {
        server.use(
            http.post(`${API}/auth/login`, () =>
                HttpResponse.json(
                    { errors: [{ status: "429", code: "too_many_requests", title: "Too Many Requests" }] },
                    { status: 429, headers: { "Retry-After": "Wed, 21 Oct 2026 07:28:00 GMT" } }
                )
            )
        );
        const err = await login({ email: "a", password: "b" }).catch((e) => e);
        expect(err.retryAfterSeconds).toBeUndefined();
    });

    it("throws the API's error detail on failure", async () => {
        await expect(login({ email: "bad", password: "bad" })).rejects.toThrow("The email or password is incorrect.");
    });

    it("throws the API's error title when the error has no detail", async () => {
        server.use(
            http.post(`${API}/auth/login`, () =>
                HttpResponse.json({ errors: [{ status: "429", title: "Too Many Requests" }] }, { status: 429 })
            )
        );
        await expect(login({ email: "a", password: "b" })).rejects.toThrow("Too Many Requests");
    });

    it("throws a generic message when the error body is not JSON:API", async () => {
        server.use(http.post(`${API}/auth/login`, () => new HttpResponse("oops", { status: 500 })));
        await expect(login({ email: "a", password: "b" })).rejects.toThrow("Failed to log in");
    });

    it("says the server can't be reached on a network error", async () => {
        server.use(http.post(`${API}/auth/login`, () => HttpResponse.error()));
        const err = await login({ email: "a", password: "b" }).catch((e) => e);
        expect(err).toBeInstanceOf(NetworkError);
        expect(err.message).toBe("Can't reach the server. Please check your connection and try again.");
    });

    it("falls back to the call's own text when the backend's error has no JSON:API body", async () => {
        server.use(http.post(`${API}/auth/login`, () => new HttpResponse("Bad Gateway", { status: 502 })));
        await expect(login({ email: "a", password: "b" })).rejects.toThrow("Failed to log in");
    });
});

describe("authApi.fetchMe", () => {
    it("reads GET /api/me and flattens the JSON:API user (with its live role) into a User", async () => {
        await expect(fetchMe()).resolves.toEqual(TEST_USER);
    });

    it("throws a generic message when the user cannot be loaded", async () => {
        server.use(http.get(`${API}/me`, () => new HttpResponse(null, { status: 500 })));
        await expect(fetchMe()).rejects.toThrow("Failed to load current user");
    });

    it("throws the API's detail when the session is gone", async () => {
        server.use(http.get(`${API}/me`, () => apiError(401, "session_ended", "Your session has ended.")));
        await expect(fetchMe()).rejects.toThrow("Your session has ended.");
    });
});

describe("authApi.logout", () => {
    it("resolves on the backend's 204", async () => {
        await expect(logout()).resolves.toBeUndefined();
    });

    it("throws a generic message when logout fails", async () => {
        server.use(http.post(`${API}/auth/logout`, () => new HttpResponse(null, { status: 503 })));
        await expect(logout()).rejects.toThrow("Failed to log out");
    });
});

describe("authApi: a 401 from the login code endpoints never triggers a refresh (AD-26)", () => {
    it.each([
        ["verification", "/auth/login-otp-verifications", () => verifyLoginCode(TEST_CHALLENGE_TOKEN, TEST_LOGIN_CODE)],
        ["resend", "/auth/login-otp-resends", () => resendLoginCode(TEST_CHALLENGE_TOKEN)],
    ])("the %s endpoint: a 401 `unauthorized` is rejected as-is, no refresh, no retry", async (_name, path, call) => {
        let calls = 0;
        let refreshed = false;
        server.use(
            http.post(`${API}${path}`, () => {
                calls += 1;
                return apiError(401, "unauthorized", "Unauthorized");
            }),
            http.post(`${API}/auth/refresh`, () => {
                refreshed = true;
                return HttpResponse.json({ meta: {} });
            })
        );

        await expect(call()).rejects.toMatchObject({ code: "unauthorized" });
        expect(refreshed).toBe(false);
        expect(calls).toBe(1);
    });
});

describe("authApi.verifyLoginCode (login step 2, AD-26)", () => {
    it("posts the challenge token and the code as a JSON:API login-otp-verifications document and returns the account", async () => {
        let body: unknown;
        server.use(
            http.post(`${API}/auth/login-otp-verifications`, async ({ request }) => {
                body = await request.json();
                return HttpResponse.json(userDocument());
            })
        );

        await expect(verifyLoginCode(TEST_CHALLENGE_TOKEN, "042917")).resolves.toEqual(TEST_USER);
        expect(body).toEqual({
            data: {
                type: "login-otp-verifications",
                attributes: { challenge_token: TEST_CHALLENGE_TOKEN, code: "042917" },
            },
        });
    });

    it.each([
        ["wrong_code", "That code is incorrect."],
        ["invalid_challenge", "This sign-in has expired. Please sign in again."],
    ])("a 422 `%s` rejects with that code and the backend's detail", async (code, detail) => {
        server.use(
            http.post(`${API}/auth/login-otp-verifications`, () => apiError(422, code, detail, "Unprocessable Entity"))
        );
        await expect(verifyLoginCode(TEST_CHALLENGE_TOKEN, "000000")).rejects.toMatchObject({ code, message: detail });
    });

    it("a 401 `account_inactive` is rejected as-is: no refresh, no retry", async () => {
        let refreshed = false;
        server.use(
            http.post(`${API}/auth/login-otp-verifications`, () =>
                apiError(401, "account_inactive", "Your account is no longer active.")
            ),
            http.post(`${API}/auth/refresh`, () => {
                refreshed = true;
                return HttpResponse.json({ meta: {} });
            })
        );

        await expect(verifyLoginCode(TEST_CHALLENGE_TOKEN, TEST_LOGIN_CODE)).rejects.toMatchObject({
            code: "account_inactive",
        });
        expect(refreshed).toBe(false);
    });

    it("says the server can't be reached on a network error", async () => {
        server.use(http.post(`${API}/auth/login-otp-verifications`, () => HttpResponse.error()));
        await expect(verifyLoginCode(TEST_CHALLENGE_TOKEN, TEST_LOGIN_CODE)).rejects.toThrow(
            "Can't reach the server. Please check your connection and try again."
        );
    });
});

describe("authApi.resendLoginCode (AD-26)", () => {
    it("posts the challenge token as a JSON:API login-otp-resends document and returns the updated challenge", async () => {
        let body: unknown;
        server.use(
            http.post(`${API}/auth/login-otp-resends`, async ({ request }) => {
                body = await request.json();
                return HttpResponse.json(challengeDocument({ resendsLeft: 1 }));
            })
        );

        const challenge = await resendLoginCode(TEST_CHALLENGE_TOKEN);

        expect(body).toEqual({
            data: { type: "login-otp-resends", attributes: { challenge_token: TEST_CHALLENGE_TOKEN } },
        });
        expect(challenge).toMatchObject({ token: TEST_CHALLENGE_TOKEN, resendsLeft: 1 });
    });

    it("a 429 before the resend time rejects with its Retry-After", async () => {
        server.use(
            http.post(`${API}/auth/login-otp-resends`, () =>
                HttpResponse.json(
                    {
                        errors: [
                            {
                                status: "429",
                                code: "too_many_requests",
                                title: "Too Many Requests",
                                detail: "Please wait a moment before asking for a new code.",
                            },
                        ],
                    },
                    { status: 429, headers: { "Retry-After": "42" } }
                )
            )
        );
        await expect(resendLoginCode(TEST_CHALLENGE_TOKEN)).rejects.toMatchObject({
            code: "too_many_requests",
            retryAfterSeconds: 42,
        });
    });

    it("says the server can't be reached on a network error", async () => {
        server.use(http.post(`${API}/auth/login-otp-resends`, () => HttpResponse.error()));
        await expect(resendLoginCode(TEST_CHALLENGE_TOKEN)).rejects.toThrow(
            "Can't reach the server. Please check your connection and try again."
        );
    });
});

describe("authApi.requestPasswordReset", () => {
    it("posts the email as a JSON:API password-reset-requests document and returns the backend's message", async () => {
        let body: unknown;
        server.use(
            http.post(`${API}/auth/password-reset-requests`, async ({ request }) => {
                body = await request.json();
                return HttpResponse.json({ meta: { message: "Check your inbox." } }, { status: 202 });
            })
        );

        await expect(requestPasswordReset("jane@example.com")).resolves.toBe("Check your inbox.");
        expect(body).toEqual({ data: { type: "password-reset-requests", attributes: { email: "jane@example.com" } } });
    });

    it("falls back to its own fixed text when the 202 carries no message", async () => {
        server.use(http.post(`${API}/auth/password-reset-requests`, () => new HttpResponse(null, { status: 202 })));
        await expect(requestPasswordReset("jane@example.com")).resolves.toBe(RESET_LINK_SENT);
    });

    it("throws the backend's validation error with the field it belongs to", async () => {
        server.use(
            http.post(`${API}/auth/password-reset-requests`, () =>
                HttpResponse.json(
                    {
                        errors: [
                            {
                                status: "422",
                                code: "unprocessable_entity",
                                title: "Unprocessable Entity",
                                detail: "Email must be a valid email address.",
                                source: { pointer: "/data/attributes/email" },
                            },
                        ],
                    },
                    { status: 422 }
                )
            )
        );
        const err = await requestPasswordReset("nope").catch((e) => e);
        expect(err).toBeInstanceOf(JsonApiError);
        expect(err.fieldErrors()).toEqual({ email: "Email must be a valid email address." });
    });
});

describe("authApi.resetPassword", () => {
    it("posts the link's token and the new password as a JSON:API password-resets document (204, no body)", async () => {
        let body: unknown;
        server.use(
            http.post(`${API}/auth/password-resets`, async ({ request }) => {
                body = await request.json();
                return new HttpResponse(null, { status: 204 });
            })
        );

        await expect(resetPassword(TEST_RESET_TOKEN, "N3w-Passw0rd")).resolves.toBeUndefined();
        expect(body).toEqual({
            data: { type: "password-resets", attributes: { token: TEST_RESET_TOKEN, password: "N3w-Passw0rd" } },
        });
    });

    it("throws invalid_token with the backend's text for a dead link", async () => {
        const err = await resetPassword("used-token", "N3w-Passw0rd").catch((e) => e);
        expect(err).toBeInstanceOf(JsonApiError);
        expect(err.code).toBe("invalid_token");
        expect(err.message).toBe("This link is invalid or has expired. Ask for a new one.");
    });

    it("falls back to its own text when the backend's error has no JSON:API body", async () => {
        server.use(http.post(`${API}/auth/password-resets`, () => new HttpResponse("Bad Gateway", { status: 502 })));
        await expect(resetPassword(TEST_RESET_TOKEN, "N3w-Passw0rd")).rejects.toThrow("Failed to set the new password");
    });
});

describe("authApi.register", () => {
    it("posts name, email and password as a JSON:API users document (202, no account in the answer)", async () => {
        let body: unknown;
        server.use(
            http.post(`${API}/auth/register`, async ({ request }) => {
                body = await request.json();
                return registerAccepted();
            })
        );

        await expect(
            register({ name: "Jane", email: " jane@example.com", password: "Passw0rd!" })
        ).resolves.toBeUndefined();
        expect(body).toEqual({
            data: { type: "users", attributes: { name: "Jane", email: " jane@example.com", password: "Passw0rd!" } },
        });
    });

    it("throws the 422 of a refused email with the backend's text on the email field", async () => {
        server.use(
            http.post(`${API}/auth/register`, () => fieldError("email", "This email can't be used to register."))
        );
        const err = await register({ name: "Jane", email: "qa@example.test", password: "Passw0rd!" }).catch((e) => e);
        expect(err).toBeInstanceOf(JsonApiError);
        expect(err.fieldErrors()).toEqual({ email: "This email can't be used to register." });
    });

    it("a 401 from register is never treated as an expired session (no refresh call)", async () => {
        let refreshes = 0;
        server.use(
            http.post(`${API}/auth/register`, () => apiError(401, "unauthorized", "Nope")),
            http.post(`${API}/auth/refresh`, () => {
                refreshes += 1;
                return HttpResponse.json({ meta: {} });
            })
        );
        await expect(register({ name: "Jane", email: "jane@example.com", password: "Passw0rd!" })).rejects.toThrow(
            "Nope"
        );
        expect(refreshes).toBe(0);
    });

    it("falls back to its own text when the backend's error has no JSON:API body", async () => {
        server.use(http.post(`${API}/auth/register`, () => new HttpResponse("Bad Gateway", { status: 502 })));
        await expect(register({ name: "Jane", email: "jane@example.com", password: "Passw0rd!" })).rejects.toThrow(
            "Failed to create the account"
        );
    });
});

describe("authApi.verifyEmail", () => {
    it("posts the link's token as a JSON:API email-verifications document (204, no body)", async () => {
        let body: unknown;
        server.use(
            http.post(`${API}/auth/email-verifications`, async ({ request }) => {
                body = await request.json();
                return new HttpResponse(null, { status: 204 });
            })
        );

        await expect(verifyEmail(TEST_VERIFY_TOKEN)).resolves.toBeUndefined();
        expect(body).toEqual({ data: { type: "email-verifications", attributes: { token: TEST_VERIFY_TOKEN } } });
    });

    it("throws invalid_token with the backend's text for a dead link", async () => {
        const err = await verifyEmail("used-token").catch((e) => e);
        expect(err).toBeInstanceOf(JsonApiError);
        expect(err.code).toBe("invalid_token");
        expect(err.message).toBe("This link is invalid or has expired. Ask for a new one.");
    });

    it("a 401 from the verification is never treated as an expired session (no refresh call)", async () => {
        let refreshes = 0;
        server.use(
            http.post(`${API}/auth/email-verifications`, () => apiError(401, "unauthorized", "Nope")),
            http.post(`${API}/auth/refresh`, () => {
                refreshes += 1;
                return HttpResponse.json({ meta: {} });
            })
        );
        await expect(verifyEmail(TEST_VERIFY_TOKEN)).rejects.toThrow("Nope");
        expect(refreshes).toBe(0);
    });

    it("falls back to its own text when the backend's error has no JSON:API body", async () => {
        server.use(
            http.post(`${API}/auth/email-verifications`, () => new HttpResponse("Bad Gateway", { status: 502 }))
        );
        await expect(verifyEmail(TEST_VERIFY_TOKEN)).rejects.toThrow("Failed to verify the email");
    });
});

describe("authApi.changePassword", () => {
    it("posts current_password and password as a JSON:API password-changes document (204, no body)", async () => {
        let body: unknown;
        server.use(
            http.post(`${API}/auth/password-changes`, async ({ request }) => {
                body = await request.json();
                return new HttpResponse(null, { status: 204 });
            })
        );

        await expect(changePassword(TEST_CURRENT_PASSWORD, "N3w-Passw0rd")).resolves.toBeUndefined();
        expect(body).toEqual({
            data: {
                type: "password-changes",
                attributes: { current_password: TEST_CURRENT_PASSWORD, password: "N3w-Passw0rd" },
            },
        });
    });

    it("throws wrong_password with the backend's text on the current_password field", async () => {
        const err = await changePassword("nope", "N3w-Passw0rd").catch((e) => e);
        expect(err).toBeInstanceOf(JsonApiError);
        expect(err.code).toBe("wrong_password");
        expect(err.fieldErrors()).toEqual({ current_password: "The current password is incorrect." });
    });

    it("falls back to its own text when the backend's error has no JSON:API body", async () => {
        server.use(http.post(`${API}/auth/password-changes`, () => new HttpResponse("Bad Gateway", { status: 502 })));
        await expect(changePassword(TEST_CURRENT_PASSWORD, "N3w-Passw0rd")).rejects.toThrow(
            "Failed to change the password"
        );
    });
});

describe("authApi.listDeviceSessions", () => {
    it("returns each signed-in device with the backend's fields, in the backend's order", async () => {
        const [mine, phone] = TEST_DEVICES;

        await expect(listDeviceSessions()).resolves.toEqual([
            {
                id: mine.id,
                userAgent: mine.user_agent,
                clientIp: mine.client_ip,
                trusted: false,
                createdAt: mine.created_at,
                lastUsedAt: mine.last_used_at,
                expiresAt: mine.expires_at,
                current: true,
            },
            {
                id: phone.id,
                userAgent: phone.user_agent,
                clientIp: phone.client_ip,
                trusted: true,
                createdAt: phone.created_at,
                lastUsedAt: phone.last_used_at,
                expiresAt: null,
                current: false,
            },
        ]);
    });

    it("falls back to its own text when the backend's error has no JSON:API body", async () => {
        server.use(http.get(`${API}/me/sessions`, () => new HttpResponse("Bad Gateway", { status: 502 })));
        await expect(listDeviceSessions()).rejects.toThrow("Failed to load your devices");
    });
});

describe("authApi.signOutDevice", () => {
    it("sends DELETE /api/me/sessions/{id} with no body (204)", async () => {
        const seen: { method: string; path: string; body: string }[] = [];
        server.use(
            http.delete(`${API}/me/sessions/:id`, async ({ request }) => {
                seen.push({ method: request.method, path: new URL(request.url).pathname, body: await request.text() });
                return new HttpResponse(null, { status: 204 });
            })
        );

        await expect(signOutDevice(TEST_DEVICES[1].id)).resolves.toBeUndefined();
        expect(seen).toEqual([{ method: "DELETE", path: `/api/me/sessions/${TEST_DEVICES[1].id}`, body: "" }]);
    });

    it("keeps an id with a slash inside one path segment", async () => {
        const paths: string[] = [];
        server.use(
            http.delete(`${API}/me/sessions/:id`, ({ request }) => {
                paths.push(new URL(request.url).pathname);
                return new HttpResponse(null, { status: 204 });
            })
        );

        await signOutDevice("a/../b");
        expect(paths).toEqual(["/api/me/sessions/a%2F..%2Fb"]);
    });

    it("throws not_found with the backend's text for a device already signed out", async () => {
        server.use(
            http.delete(`${API}/me/sessions/:id`, () =>
                apiError(404, "not_found", "That session doesn't exist.", "Not Found")
            )
        );
        const err = await signOutDevice("gone").catch((e) => e);
        expect(err).toBeInstanceOf(JsonApiError);
        expect(err.status).toBe(404);
        expect(err.message).toBe("That session doesn't exist.");
    });

    it("falls back to its own text when the backend's error has no JSON:API body", async () => {
        server.use(http.delete(`${API}/me/sessions/:id`, () => new HttpResponse("Bad Gateway", { status: 502 })));
        await expect(signOutDevice("x")).rejects.toThrow("Failed to sign the device out");
    });
});
