import express, { Router } from "express";
import {
    DUMMY_CREDENTIALS,
    DUMMY_USER,
    REGISTER_ACCEPTED_MESSAGE,
    MAX_WRONG_CURRENT_PASSWORDS,
    TOO_MANY_WRONG_PASSWORDS,
    WRONG_CURRENT_PASSWORD,
    WRONG_CURRENT_WINDOW_MS,
    MOCK_CURRENT_SESSION_ID,
    MOCK_PUSH_PUBLIC_KEY,
    PUSH_SUBSCRIPTION_NOT_FOUND,
    SESSION_NOT_FOUND,
    accessTokenIssuedAt,
    demoDevices,
    sessionResource,
    MAX_WRONG_CODES,
    MOCK_LOGIN_CODE,
    INVALID_RESET_TOKEN,
    LOGIN_CODE_TTL_MS,
    RESET_LINK_SENT_MESSAGE,
    RESET_LINK_TTL_MS,
    RESERVED_EMAIL,
    VERIFY_LINK_TTL_MS,
    RESEND_INTERVAL_MS,
    type MockChallenge,
    apiError,
    challengeDocument,
    clearSession,
    isTrustedRefreshToken,
    isTrustedSession,
    isValidRefreshToken,
    issueSession,
    mockMe,
    newChallenge,
    userDocument,
} from "./mockAuth";
import crypto from "node:crypto";
import { newPasswordProblem } from "../service/newPassword";
import { ACCESS_COOKIE, JSON_API, REFRESH_COOKIE } from "../service/session";

// Simulated network latency so the dummy endpoints feel like a real API call
// (login "loading" states etc.) instead of resolving instantly. Tests pass 0.
export const MOCK_LATENCY_MS = 400;

/**
 * Mock of the backend's session endpoints (mounted on /api with MOCK_AUTH=true):
 * POST /auth/login (202 + a challenge: login is two steps, AD-26),
 * POST /auth/login-otp-verifications, POST /auth/login-otp-resends,
 * POST /auth/refresh, POST /auth/logout, GET /me,
 * POST /auth/password-reset-requests (prints the link to the console: there is no email),
 * POST /auth/password-resets (the new password works for the next login, until the server restarts),
 * POST /auth/register (same answer for a new and a taken email; prints the verification link, or the "already have an
 * account" notice without the backend's limit of 3 an hour; the new account can't sign in: login knows only the demo one),
 * POST /auth/email-verifications,
 * POST /auth/password-changes (needs the access cookie; 5 wrong current passwords per 15 min, then a 429 until the
 * window ends: simpler than the backend, which then allows one more try every 3 min),
 * GET /me/sessions (this browser, from the request, plus two demo devices), DELETE /me/sessions/:id (a demo device
 * goes away until the server restarts; this browser's id is a logout; a password change or reset removes the demo ones).
 * GET /app-config (the web push key), POST /me/push-subscriptions, DELETE /me/push-subscriptions/:id (AD-41: kept until
 * a logout or a restart; nothing is ever sent).
 * Bodies are parsed per route, never router-wide, so a request this router
 * doesn't handle reaches the /api proxy with its body untouched.
 * `now` is the clock (tests pass their own to reach expiry and resend times).
 */
export function createAuthRouter(latencyMs: number = MOCK_LATENCY_MS, now: () => number = Date.now): Router {
    const delay = () => new Promise((resolve) => setTimeout(resolve, latencyMs));
    const json = express.json({ type: [JSON_API, "application/json"] });
    const authRouter = Router();
    // Every JSON answer of the mock is JSON:API, like the backend's. Set when it answers, not before: a request
    // this router doesn't handle goes on to the proxy without it.
    authRouter.use((_req, res, next) => {
        const send = res.json.bind(res);
        res.json = (body) => {
            res.type(JSON_API);
            return send(body);
        };
        next();
    });
    // The one account's pending login: a new login replaces it, a right code or the 5th wrong one ends it.
    let pending: MockChallenge | null = null;
    // The account's password: a reset changes it for this router's lifetime (a restart brings back the demo one).
    let password = DUMMY_CREDENTIALS.password;
    // The newest reset link: asking again replaces it (earlier links stop working), it works once and 1 hour.
    let resetLink: { token: string; expiresAt: number } | null = null;
    // Accounts made through register (lowercase emails) and their verification links (token -> expiry).
    const registered = new Set<string>([DUMMY_CREDENTIALS.email]);
    const verifyLinks = new Map<string, number>();
    // Password change: wrong current passwords in the window that started with the first of them.
    let wrongCurrent = { count: 0, windowEndsAt: 0 };
    // The other signed-in devices of the device list (this browser is added per request).
    let otherDevices = demoDevices();
    // Web push subscriptions (endpoint -> id): the same endpoint again keeps its id.
    const pushSubscriptions = new Map<string, string>();
    let lastPushId = 0;
    const fieldProblem = (field: string, detail: string) => ({
        status: "422",
        code: "unprocessable_entity",
        title: "Unprocessable Entity",
        detail,
        source: { pointer: `/data/attributes/${field}` },
    });

    const invalidChallenge = (detail = "This sign-in has expired. Please sign in again.") =>
        apiError(422, "invalid_challenge", "Unprocessable Entity", detail);

    /** The pending login the token names, if it is still alive. */
    const liveChallenge = (token: unknown): MockChallenge | null => {
        if (!pending || typeof token !== "string" || token !== pending.token) return null;
        if (now() >= pending.expiresAt) {
            pending = null;
            return null;
        }
        return pending;
    };

    authRouter.post("/auth/login", json, async (req, res) => {
        await delay();
        const attributes = req.body?.data?.attributes ?? {};

        if (attributes.email !== DUMMY_CREDENTIALS.email || attributes.password !== password) {
            res.status(401).json(apiError(401, "unauthorized", "Unauthorized", "The email or password is incorrect."));
            return;
        }

        // Right password: no cookie yet, the code goes to the account's email (here: always MOCK_LOGIN_CODE).
        // "Remember this device" is decided here and applies once the code is verified.
        pending = newChallenge(now(), attributes.trust_device === true);
        res.status(202).json(challengeDocument(pending));
    });

    authRouter.post("/auth/login-otp-verifications", json, async (req, res) => {
        await delay();
        const { challenge_token: token, code } = req.body?.data?.attributes ?? {};

        if (typeof code !== "string" || !/^\d{6}$/.test(code) || typeof token !== "string" || !token) {
            res.status(422).json(
                apiError(422, "unprocessable_entity", "Unprocessable Entity", "The code must be exactly 6 digits.")
            );
            return;
        }
        const challenge = liveChallenge(token);
        if (!challenge) {
            res.status(422).json(invalidChallenge());
            return;
        }
        if (code !== MOCK_LOGIN_CODE) {
            challenge.wrongCodes += 1;
            if (challenge.wrongCodes >= MAX_WRONG_CODES) {
                pending = null;
                res.status(422).json(invalidChallenge("Too many wrong codes. Please sign in again."));
                return;
            }
            res.status(422).json(apiError(422, "wrong_code", "Unprocessable Entity", "That code is incorrect."));
            return;
        }

        pending = null; // a code works once
        issueSession(res, Date.now(), challenge.trusted);
        res.status(200).json(userDocument(DUMMY_USER));
    });

    authRouter.post("/auth/login-otp-resends", json, async (req, res) => {
        await delay();
        const token = req.body?.data?.attributes?.challenge_token;
        if (typeof token !== "string" || !token) {
            res.status(422).json(
                apiError(422, "unprocessable_entity", "Unprocessable Entity", "challenge_token is required.")
            );
            return;
        }
        const challenge = liveChallenge(token);
        if (!challenge) {
            res.status(422).json(invalidChallenge());
            return;
        }
        if (challenge.resendsLeft <= 0) {
            res.status(422).json(
                apiError(
                    422,
                    "resend_limit_reached",
                    "Unprocessable Entity",
                    "No more codes can be sent for this sign-in. Please sign in again."
                )
            );
            return;
        }
        const waitMs = challenge.resendAvailableAt - now();
        if (waitMs > 0) {
            res.setHeader("Retry-After", String(Math.ceil(waitMs / 1000)));
            res.status(429).json(
                apiError(
                    429,
                    "too_many_requests",
                    "Too Many Requests",
                    "Please wait a moment before asking for a new code."
                )
            );
            return;
        }

        challenge.resendsLeft -= 1;
        challenge.expiresAt = now() + LOGIN_CODE_TTL_MS;
        challenge.resendAvailableAt = now() + RESEND_INTERVAL_MS;
        res.status(200).json(challengeDocument(challenge));
    });

    authRouter.post("/auth/password-reset-requests", json, async (req, res) => {
        await delay();
        const email = req.body?.data?.attributes?.email;
        if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            res.status(422).json(
                apiError(
                    422,
                    "unprocessable_entity",
                    "Unprocessable Entity",
                    "Email must be a valid email address.",
                    "/data/attributes/email"
                )
            );
            return;
        }
        // Same answer for every email, so the mock can't tell which accounts exist either.
        if (email === DUMMY_CREDENTIALS.email) {
            resetLink = { token: crypto.randomBytes(32).toString("base64url"), expiresAt: now() + RESET_LINK_TTL_MS };
            console.info(`[mock] password reset link for ${email}: /reset-password?token=${resetLink.token}`);
        }
        res.status(202).json({
            jsonapi: { version: "1.1" },
            meta: { message: RESET_LINK_SENT_MESSAGE },
            links: { self: "/api/auth/password-reset-requests" },
        });
    });

    authRouter.post("/auth/password-resets", json, async (req, res) => {
        await delay();
        const { token, password: newPassword } = req.body?.data?.attributes ?? {};
        const unprocessable = (detail: string, field: string) =>
            res
                .status(422)
                .json(
                    apiError(422, "unprocessable_entity", "Unprocessable Entity", detail, `/data/attributes/${field}`)
                );

        if (typeof token !== "string" || !token || token.length > 64) {
            unprocessable("Token cannot be blank.", "token");
            return;
        }
        const problem = typeof newPassword === "string" ? newPasswordProblem(newPassword) : "Password cannot be blank.";
        if (problem) {
            unprocessable(problem, "password");
            return;
        }
        if (!resetLink || token !== resetLink.token || now() >= resetLink.expiresAt) {
            res.status(422).json(
                apiError(422, "invalid_token", "Unprocessable Entity", INVALID_RESET_TOKEN, "/data/attributes/token")
            );
            return;
        }

        resetLink = null; // a link works once
        pending = null; // a reset ends the pending logins
        password = newPassword;
        otherDevices = []; // every other device is signed out
        res.sendStatus(204);
    });

    authRouter.post("/auth/register", json, async (req, res) => {
        await delay();
        const { name, email, password: newPassword } = req.body?.data?.attributes ?? {};
        const trimmedName = typeof name === "string" ? name.trim() : "";
        const trimmedEmail = typeof email === "string" ? email.trim() : "";
        const problems = [];
        if (!trimmedName) problems.push(fieldProblem("name", "Name cannot be blank."));
        else if (trimmedName.length > 255)
            problems.push(fieldProblem("name", "Name must be at most 255 characters long."));
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail) || trimmedEmail.length > 255) {
            problems.push(fieldProblem("email", "Email must be a valid email address."));
        }
        const passwordProblem =
            typeof newPassword === "string" ? newPasswordProblem(newPassword) : "Password cannot be blank.";
        if (passwordProblem) problems.push(fieldProblem("password", passwordProblem));
        if (problems.length > 0) {
            res.status(422).json({ errors: problems });
            return;
        }
        if (/\.test$/i.test(trimmedEmail)) {
            res.status(422).json({ errors: [fieldProblem("email", RESERVED_EMAIL)] });
            return;
        }
        // Same answer for a new and a taken email; only the "email" (here: the console) differs.
        const account = trimmedEmail.toLowerCase();
        if (registered.has(account)) {
            console.info(`[mock] "You already have an account" email for ${account}: sign in or use "Forgot password"`);
        } else {
            registered.add(account);
            const token = crypto.randomBytes(32).toString("base64url");
            verifyLinks.set(token, now() + VERIFY_LINK_TTL_MS);
            console.info(`[mock] email verification link for ${trimmedEmail}: /verify-email?token=${token}`);
        }
        res.status(202).json({
            jsonapi: { version: "1.1" },
            meta: { message: REGISTER_ACCEPTED_MESSAGE },
            links: { self: "/api/auth/register" },
        });
    });

    authRouter.post("/auth/email-verifications", json, async (req, res) => {
        await delay();
        const token = req.body?.data?.attributes?.token;
        if (typeof token !== "string" || !token || token.length > 64) {
            res.status(422).json({ errors: [fieldProblem("token", "Token cannot be blank.")] });
            return;
        }
        const expiresAt = verifyLinks.get(token);
        if (expiresAt === undefined || now() >= expiresAt) {
            res.status(422).json(
                apiError(422, "invalid_token", "Unprocessable Entity", INVALID_RESET_TOKEN, "/data/attributes/token")
            );
            return;
        }
        verifyLinks.delete(token); // a link works once
        res.sendStatus(204);
    });

    authRouter.post("/auth/password-changes", json, async (req, res) => {
        await delay();
        const me = mockMe(req.cookies?.[ACCESS_COOKIE], now());
        if (me.status !== 200) {
            res.status(me.status).json(me.body);
            return;
        }
        const { current_password: currentPassword, password: newPassword } = req.body?.data?.attributes ?? {};
        const problems = [];
        if (typeof currentPassword !== "string" || !currentPassword) {
            problems.push(fieldProblem("current_password", "Current password is required."));
        }
        const newProblem =
            typeof newPassword === "string" && newPassword
                ? newPasswordProblem(newPassword, "New password")
                : "New password is required.";
        if (newProblem) problems.push(fieldProblem("password", newProblem));
        if (problems.length > 0) {
            res.status(422).json({ errors: problems });
            return;
        }

        if (now() >= wrongCurrent.windowEndsAt) wrongCurrent = { count: 0, windowEndsAt: 0 };
        if (wrongCurrent.count >= MAX_WRONG_CURRENT_PASSWORDS) {
            // Past the limit the right password is refused too, until the window ends.
            res.setHeader("Retry-After", String(Math.ceil((wrongCurrent.windowEndsAt - now()) / 1000)));
            res.status(429).json(apiError(429, "too_many_requests", "Too Many Requests", TOO_MANY_WRONG_PASSWORDS));
            return;
        }
        if (currentPassword !== password) {
            if (wrongCurrent.count === 0) wrongCurrent.windowEndsAt = now() + WRONG_CURRENT_WINDOW_MS;
            wrongCurrent.count += 1;
            res.status(422).json(
                apiError(
                    422,
                    "wrong_password",
                    "Unprocessable Entity",
                    WRONG_CURRENT_PASSWORD,
                    "/data/attributes/current_password"
                )
            );
            return;
        }

        wrongCurrent = { count: 0, windowEndsAt: 0 }; // the right password refills the budget
        password = newPassword;
        otherDevices = []; // every other device is signed out
        pending = null; // a change ends the pending logins
        res.sendStatus(204);
    });

    authRouter.post("/auth/refresh", async (req, res) => {
        await delay();

        if (!isValidRefreshToken(req.cookies?.[REFRESH_COOKIE])) {
            // Can never succeed again: clear both cookies, like the backend.
            clearSession(res);
            res.status(401).json(
                apiError(401, "session_expired", "Unauthorized", "Your session has expired. Please log in again.")
            );
            return;
        }

        issueSession(res, Date.now(), isTrustedRefreshToken(req.cookies?.[REFRESH_COOKIE]));
        res.status(200).json({ meta: {} });
    });

    authRouter.get("/me", async (req, res) => {
        await delay();
        const { status, body } = mockMe(req.cookies?.[ACCESS_COOKIE]);
        res.status(status).json(body);
    });

    authRouter.get("/me/sessions", async (req, res) => {
        await delay();
        const accessToken = req.cookies?.[ACCESS_COOKIE];
        const me = mockMe(accessToken, now());
        if (me.status !== 200) {
            res.status(me.status).json(me.body);
            return;
        }
        const at = now();
        const issuedAt = accessTokenIssuedAt(accessToken);
        const current = sessionResource(
            MOCK_CURRENT_SESSION_ID,
            {
                userAgent: req.get("user-agent") ?? "",
                clientIp: req.ip ?? "",
                trusted: isTrustedSession(accessToken),
                signedInAt: issuedAt,
                lastUsedAt: issuedAt,
            },
            true
        );
        const others = otherDevices.map((d) =>
            sessionResource(d.id, { ...d, signedInAt: at - d.signedInAgoMs, lastUsedAt: at - d.lastUsedAgoMs }, false)
        );
        // The backend's default order: most recently used first.
        const data = [current, ...others].sort((x, y) =>
            y.attributes.last_used_at.localeCompare(x.attributes.last_used_at)
        );
        res.status(200).json({ jsonapi: { version: "1.1" }, data, links: { self: "/api/me/sessions" } });
    });

    authRouter.delete("/me/sessions/:id", async (req, res) => {
        await delay();
        const me = mockMe(req.cookies?.[ACCESS_COOKIE], now());
        if (me.status !== 200) {
            res.status(me.status).json(me.body);
            return;
        }
        const { id } = req.params;
        if (id === MOCK_CURRENT_SESSION_ID) {
            clearSession(res); // signing out this session is a logout
            pushSubscriptions.clear();
            res.sendStatus(204);
            return;
        }
        if (!otherDevices.some((d) => d.id === id)) {
            res.status(404).json(apiError(404, "not_found", "Not Found", SESSION_NOT_FOUND));
            return;
        }
        otherDevices = otherDevices.filter((d) => d.id !== id);
        res.sendStatus(204);
    });

    authRouter.get("/app-config", async (req, res) => {
        await delay();
        const me = mockMe(req.cookies?.[ACCESS_COOKIE], now());
        if (me.status !== 200) {
            res.status(me.status).json(me.body);
            return;
        }
        res.status(200).json({
            jsonapi: { version: "1.1" },
            data: { type: "app-configs", id: "current", attributes: { web_push_public_key: MOCK_PUSH_PUBLIC_KEY } },
            links: { self: "/api/app-config" },
        });
    });

    authRouter.post("/me/push-subscriptions", json, async (req, res) => {
        await delay();
        const me = mockMe(req.cookies?.[ACCESS_COOKIE], now());
        if (me.status !== 200) {
            res.status(me.status).json(me.body);
            return;
        }
        const { endpoint, p256dh, auth } = req.body?.data?.attributes ?? {};
        const problems = [];
        if (typeof endpoint !== "string" || !endpoint.startsWith("https://")) {
            problems.push(fieldProblem("endpoint", "Invalid push subscription endpoint."));
        }
        if (typeof p256dh !== "string" || !p256dh) problems.push(fieldProblem("p256dh", "P256DH key is required."));
        if (typeof auth !== "string" || !auth) problems.push(fieldProblem("auth", "Auth secret is required."));
        if (problems.length > 0) {
            res.status(422).json({ errors: problems });
            return;
        }
        const id = pushSubscriptions.get(endpoint) ?? String(++lastPushId);
        pushSubscriptions.set(endpoint, id);
        res.status(201)
            .location(`/api/me/push-subscriptions/${id}`)
            .json({
                jsonapi: { version: "1.1" },
                data: {
                    type: "push-subscriptions",
                    id,
                    attributes: {
                        endpoint,
                        user_agent: req.get("user-agent") ?? "",
                        last_used_at: null,
                        created_at: new Date(now()).toISOString(),
                    },
                },
            });
    });

    authRouter.delete("/me/push-subscriptions/:id", async (req, res) => {
        await delay();
        const me = mockMe(req.cookies?.[ACCESS_COOKIE], now());
        if (me.status !== 200) {
            res.status(me.status).json(me.body);
            return;
        }
        const stored = [...pushSubscriptions].find(([, id]) => id === req.params.id);
        if (!stored) {
            res.status(404).json(apiError(404, "not_found", "Not Found", PUSH_SUBSCRIPTION_NOT_FOUND));
            return;
        }
        pushSubscriptions.delete(stored[0]);
        res.sendStatus(204);
    });

    authRouter.post("/auth/logout", async (_req, res) => {
        await delay();
        pushSubscriptions.clear();
        clearSession(res);
        res.sendStatus(204);
    });

    return authRouter;
}
