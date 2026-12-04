import express, { Router } from "express";
import {
    DUMMY_CREDENTIALS,
    DUMMY_USER,
    MAX_WRONG_CODES,
    MOCK_LOGIN_CODE,
    LOGIN_CODE_TTL_MS,
    RESEND_INTERVAL_MS,
    type MockChallenge,
    apiError,
    challengeDocument,
    clearSession,
    isValidRefreshToken,
    issueSession,
    mockMe,
    newChallenge,
    userDocument,
} from "./mockAuth";
import { ACCESS_COOKIE, JSON_API, REFRESH_COOKIE } from "../service/session";

// Simulated network latency so the dummy endpoints feel like a real API call
// (login "loading" states etc.) instead of resolving instantly. Tests pass 0.
export const MOCK_LATENCY_MS = 400;

/**
 * Mock of the backend's session endpoints (mounted on /api with MOCK_AUTH=true):
 * POST /auth/login (202 + a challenge: login is two steps, AD-26),
 * POST /auth/login-otp-verifications, POST /auth/login-otp-resends,
 * POST /auth/refresh, POST /auth/logout, GET /me.
 * Bodies are parsed per route, never router-wide, so a request this router
 * doesn't handle reaches the /api proxy with its body untouched.
 * `now` is the clock (tests pass their own to reach expiry and resend times).
 */
export function createAuthRouter(latencyMs: number = MOCK_LATENCY_MS, now: () => number = Date.now): Router {
    const delay = () => new Promise((resolve) => setTimeout(resolve, latencyMs));
    const json = express.json({ type: [JSON_API, "application/json"] });
    const authRouter = Router();
    // The one account's pending login: a new login replaces it, a right code or the 5th wrong one ends it.
    let pending: MockChallenge | null = null;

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
        const { email, password } = req.body?.data?.attributes ?? {};

        if (email !== DUMMY_CREDENTIALS.email || password !== DUMMY_CREDENTIALS.password) {
            res.status(401).json(
                apiError(401, "unauthorized", "Unauthorized", "The email or password is incorrect.")
            );
            return;
        }

        // Right password: no cookie yet, the code goes to the account's email (here: always MOCK_LOGIN_CODE).
        pending = newChallenge(now());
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
        issueSession(res);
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
                apiError(429, "too_many_requests", "Too Many Requests", "Please wait a moment before asking for a new code.")
            );
            return;
        }

        challenge.resendsLeft -= 1;
        challenge.expiresAt = now() + LOGIN_CODE_TTL_MS;
        challenge.resendAvailableAt = now() + RESEND_INTERVAL_MS;
        res.status(200).json(challengeDocument(challenge));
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

        issueSession(res);
        res.status(200).json({ meta: {} });
    });

    authRouter.get("/me", async (req, res) => {
        await delay();
        const { status, body } = mockMe(req.cookies?.[ACCESS_COOKIE]);
        res.status(status).json(body);
    });

    authRouter.post("/auth/logout", async (_req, res) => {
        await delay();
        clearSession(res);
        res.sendStatus(204);
    });

    return authRouter;
}
