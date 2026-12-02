import express, { Router } from "express";
import { DUMMY_CREDENTIALS, DUMMY_USER, apiError, clearSession, isValidRefreshToken, issueSession, mockMe, userDocument } from "./mockAuth";
import { ACCESS_COOKIE, JSON_API, REFRESH_COOKIE } from "../service/session";

// Simulated network latency so the dummy endpoints feel like a real API call
// (login "loading" states etc.) instead of resolving instantly. Tests pass 0.
export const MOCK_LATENCY_MS = 400;

/**
 * Mock of the backend's session endpoints (mounted on /api with MOCK_AUTH=true):
 * POST /auth/login, POST /auth/refresh, POST /auth/logout, GET /me.
 * Bodies are parsed per route, never router-wide, so a request this router
 * doesn't handle reaches the /api proxy with its body untouched.
 */
export function createAuthRouter(latencyMs: number = MOCK_LATENCY_MS): Router {
    const delay = () => new Promise((resolve) => setTimeout(resolve, latencyMs));
    const json = express.json({ type: [JSON_API, "application/json"] });
    const authRouter = Router();

    authRouter.post("/auth/login", json, async (req, res) => {
        await delay();
        const { email, password } = req.body?.data?.attributes ?? {};

        if (email !== DUMMY_CREDENTIALS.email || password !== DUMMY_CREDENTIALS.password) {
            res.status(401).json(
                apiError(401, "unauthorized", "Unauthorized", "The email or password is incorrect.")
            );
            return;
        }

        issueSession(res);
        res.status(200).json(userDocument(DUMMY_USER));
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
