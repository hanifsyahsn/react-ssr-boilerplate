import type { CookieOptions, Response } from "express";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "../service/session";
import type { JsonApiDataResponse, JsonApiErrorResponse, User, UserAttributes } from "../types/auth";

// Dummy backend for running the boilerplate without the real API
// (MOCK_AUTH=true). It follows the backend's session contract (cookie names
// and paths, cookie lifetime, 401 codes, JSON:API bodies) but has no database
// and no token signing. It does not simulate refresh_superseded,
// session_ended or account_inactive: test those against the real backend.
export const DUMMY_CREDENTIALS = {
    email: "demo@example.com",
    password: "password123",
};

export const DUMMY_USER: User = {
    id: "1",
    email: DUMMY_CREDENTIALS.email,
    name: "Demo User",
    role: "user",
};

export const ACCESS_TOKEN_TTL_MS = 15 * 60 * 1000; // the token inside: 15 minutes
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // both cookies: the refresh token's lifetime

const ACCESS_PREFIX = "mock-access.";
const REFRESH_PREFIX = "mock-refresh.";

const base: CookieOptions = { httpOnly: true, sameSite: "lax" };
// The refresh cookie only goes to /api/auth, so page requests (SSR) never see it.
const accessCookie: CookieOptions = { ...base, path: "/" };
const refreshCookie: CookieOptions = { ...base, path: "/api/auth" };

export function apiError(status: number, code: string, title: string, detail: string): JsonApiErrorResponse {
    return { errors: [{ status: String(status), code, title, detail }] };
}

export function userDocument(user: User): JsonApiDataResponse<UserAttributes> {
    const { id, ...attributes } = user;
    return { data: { type: "users", id, attributes } };
}

/**
 * Like the real backend, both cookies live as long as the session; only the
 * access token *inside* expires after 15 minutes (then `/me` is a 401
 * `unauthorized` and the browser refreshes).
 */
export function issueSession(res: Response, now = Date.now()): void {
    res.cookie(ACCESS_COOKIE, `${ACCESS_PREFIX}${now + ACCESS_TOKEN_TTL_MS}`, {
        ...accessCookie,
        maxAge: SESSION_TTL_MS,
    });
    res.cookie(REFRESH_COOKIE, `${REFRESH_PREFIX}${now}`, { ...refreshCookie, maxAge: SESSION_TTL_MS });
}

export function clearSession(res: Response): void {
    res.clearCookie(ACCESS_COOKIE, accessCookie);
    res.clearCookie(REFRESH_COOKIE, refreshCookie);
}

export function isValidRefreshToken(token?: string): boolean {
    return Boolean(token?.startsWith(REFRESH_PREFIX));
}

/** `GET /api/me` of the mock: the same status and body the real backend would give. */
export function mockMe(accessToken?: string, now = Date.now()): { status: number; body: unknown } {
    const expiresAt = accessToken?.startsWith(ACCESS_PREFIX) ? Number(accessToken.slice(ACCESS_PREFIX.length)) : 0;
    if (!(expiresAt > now)) {
        return {
            status: 401,
            body: apiError(401, "unauthorized", "Unauthorized", "You're not authorized to perform this action."),
        };
    }
    return { status: 200, body: userDocument(DUMMY_USER) };
}
