import crypto from "node:crypto";
import type { CookieOptions, Response } from "express";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "../service/session";
import type { DeviceSessionAttributes, LoginChallengeAttributes, User, UserAttributes } from "../types/auth";
import type { JsonApiDataResponse, JsonApiErrorResponse } from "../types/jsonApi";

// Dummy backend for running the boilerplate without the real API
// (MOCK_AUTH=true). It follows the backend's session contract (cookie names
// and paths, cookie lifetime, 401 codes, JSON:API bodies, the two-step login
// with an email code: always MOCK_LOGIN_CODE, the password reset and email
// verification links: printed to the server console) but has no database, no
// email and no token signing. Accounts made through register can verify their
// email but never sign in: login knows only the demo account. It does not simulate refresh_superseded, session_ended or
// account_inactive, and a password reset doesn't end the signed-in sessions
// (its cookies hold no session to revoke): test those against the real backend.
// "Remember this device" (`trust_device`) is kept in the cookies' values, so the device list shows it, but an
// untrusted session is not cut 7 days after sign-in: both kinds live as long as their cookies.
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

/** The mock's emailed sign-in code (AD-26): there is no email, so it is always this one. */
export const MOCK_LOGIN_CODE = "123456";
export const LOGIN_CODE_TTL_MS = 5 * 60 * 1000; // a code works 5 minutes
export const RESEND_INTERVAL_MS = 60 * 1000; // at least 60 s between sends
export const MAX_RESENDS = 3;
export const MAX_WRONG_CODES = 5; // the 5th wrong code ends the challenge
export const RESET_LINK_TTL_MS = 60 * 60 * 1000; // a reset link works 1 hour, once
export const MAX_WRONG_CURRENT_PASSWORDS = 5; // password change: wrong current passwords per window
export const WRONG_CURRENT_WINDOW_MS = 15 * 60 * 1000;
export const VERIFY_LINK_TTL_MS = 24 * 60 * 60 * 1000; // a verification link works 24 hours, once

/** The answer to every "forgot password" request, known email or not (the backend never tells). */
export const RESET_LINK_SENT_MESSAGE = "If an account exists for that email, we've sent a link to reset the password.";
/** The backend's text for an emailed link (reset, verification) that is unknown, used or expired. */
export const INVALID_RESET_TOKEN = "This link is invalid or has expired. Ask for a new one.";
/** Password change: the current password is wrong. */
export const WRONG_CURRENT_PASSWORD = "The current password is incorrect.";
export const TOO_MANY_WRONG_PASSWORDS = "Too many wrong attempts. Please wait a few minutes and try again.";
/** The answer to every register that passes its checks, new email or taken (the backend never tells). */
export const REGISTER_ACCEPTED_MESSAGE = "Check your email: we've sent the next step to that address.";
/** Device sign-out: an id that isn't one of the caller's live sessions (unknown, already signed out, not a UUID). */
export const SESSION_NOT_FOUND = "That session doesn't exist.";
/** Register: an address under `.test`, kept for the backend's test accounts. */
export const RESERVED_EMAIL = "This email can't be used to register.";

/** A pending login of the mock's one account. A new login replaces it, like the backend's "only the latest code". */
export interface MockChallenge {
    token: string;
    expiresAt: number;
    resendAvailableAt: number;
    resendsLeft: number;
    wrongCodes: number;
    /** The login asked to remember this device (`trust_device: true`). */
    trusted: boolean;
}

export function newChallenge(now: number, trusted = false): MockChallenge {
    return {
        token: crypto.randomBytes(32).toString("base64url"),
        expiresAt: now + LOGIN_CODE_TTL_MS,
        resendAvailableAt: now + RESEND_INTERVAL_MS,
        resendsLeft: MAX_RESENDS,
        wrongCodes: 0,
        trusted,
    };
}

export function challengeDocument(challenge: MockChallenge): JsonApiDataResponse<LoginChallengeAttributes> {
    return {
        data: {
            type: "login-challenges",
            id: challenge.token.slice(0, 8),
            attributes: {
                challenge_token: challenge.token,
                email_masked: "d***@example.com",
                expires_at: new Date(challenge.expiresAt).toISOString(),
                resend_available_at: new Date(challenge.resendAvailableAt).toISOString(),
                resends_left: challenge.resendsLeft,
            },
        },
    };
}

export const ACCESS_TOKEN_TTL_MS = 15 * 60 * 1000; // the token inside: 15 minutes
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // both cookies: the refresh token's lifetime

const ACCESS_PREFIX = "mock-access.";
const REFRESH_PREFIX = "mock-refresh.";
// Appended to both cookie values of a session signed in with "Remember this device".
const TRUSTED_SUFFIX = ".trusted";

/** The mock access token's expiry (0 when it isn't one) and whether its session is remembered. */
function readAccessToken(token?: string): { expiresAt: number; trusted: boolean } {
    if (!token?.startsWith(ACCESS_PREFIX)) return { expiresAt: 0, trusted: false };
    const trusted = token.endsWith(TRUSTED_SUFFIX);
    const value = token.slice(ACCESS_PREFIX.length, trusted ? -TRUSTED_SUFFIX.length : undefined);
    return { expiresAt: Number(value), trusted };
}

const base: CookieOptions = { httpOnly: true, sameSite: "lax" };
// The refresh cookie only goes to /api/auth, so page requests (SSR) never see it.
const accessCookie: CookieOptions = { ...base, path: "/" };
const refreshCookie: CookieOptions = { ...base, path: "/api/auth" };

export function apiError(
    status: number,
    code: string,
    title: string,
    detail: string,
    pointer?: string
): JsonApiErrorResponse {
    const error = { status: String(status), code, title, detail };
    return { errors: [pointer ? { ...error, source: { pointer } } : error] };
}

export function userDocument(user: User): JsonApiDataResponse<UserAttributes> {
    const { id, ...attributes } = user;
    return { data: { type: "users", id, attributes } };
}

/**
 * Like the real backend, both cookies live as long as the session; only the
 * access token *inside* expires after 15 minutes (then `/me` is a 401
 * `unauthorized` and the browser refreshes). `trusted`: signed in with "Remember this device".
 */
export function issueSession(res: Response, now = Date.now(), trusted = false): void {
    const suffix = trusted ? TRUSTED_SUFFIX : "";
    res.cookie(ACCESS_COOKIE, `${ACCESS_PREFIX}${now + ACCESS_TOKEN_TTL_MS}${suffix}`, {
        ...accessCookie,
        maxAge: SESSION_TTL_MS,
    });
    res.cookie(REFRESH_COOKIE, `${REFRESH_PREFIX}${now}${suffix}`, { ...refreshCookie, maxAge: SESSION_TTL_MS });
}

export function clearSession(res: Response): void {
    res.clearCookie(ACCESS_COOKIE, accessCookie);
    res.clearCookie(REFRESH_COOKIE, refreshCookie);
}

export function isValidRefreshToken(token?: string): boolean {
    return Boolean(token?.startsWith(REFRESH_PREFIX));
}

/** A refresh keeps the session's "Remember this device" choice. */
export function isTrustedRefreshToken(token?: string): boolean {
    return isValidRefreshToken(token) && Boolean(token?.endsWith(TRUSTED_SUFFIX));
}

/** Whether the session of this access cookie was signed in with "Remember this device". */
export function isTrustedSession(accessToken?: string): boolean {
    return readAccessToken(accessToken).trusted;
}

/** `GET /api/me` of the mock: the same status and body the real backend would give. */
export function mockMe(accessToken?: string, now = Date.now()): { status: number; body: unknown } {
    const { expiresAt } = readAccessToken(accessToken);
    if (!(expiresAt > now)) {
        return {
            status: 401,
            body: apiError(401, "unauthorized", "Unauthorized", "You're not authorized to perform this action."),
        };
    }
    return { status: 200, body: userDocument(DUMMY_USER) };
}

/**
 * The mock's web push key (AD-41): a real P-256 public key, so browsers accept it. Its private half was thrown away:
 * the mock stores subscriptions but never sends a push.
 */
export const MOCK_PUSH_PUBLIC_KEY =
    "BGg-39n_FpLyVAYiCWYQj4cYiZb8ooTP_gVWXe2CUPWtFjoEETHauJdC7Nlkais0MX2kQbiSaLo9bLGJ0yk9Y1s";
/** Deleting a push subscription that isn't stored (unknown, already deleted). */
export const PUSH_SUBSCRIPTION_NOT_FOUND = "Push subscription not found.";

/** The id the mock gives this browser's own session in the device list. */
export const MOCK_CURRENT_SESSION_ID = "00000000-0000-4000-8000-000000000001";

const HOUR_MS = 60 * 60 * 1000;

/** A demo device of the mock's device list; times are ms before the request. */
export interface MockDevice {
    id: string;
    userAgent: string;
    clientIp: string;
    trusted: boolean;
    signedInAgoMs: number;
    lastUsedAgoMs: number;
}

/** The two other devices the mock's account starts with (a sign-out, a password change or a reset removes them). */
export function demoDevices(): MockDevice[] {
    return [
        {
            id: "00000000-0000-4000-8000-0000000000a1",
            userAgent:
                "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
            clientIp: "203.0.113.24",
            trusted: true,
            signedInAgoMs: 72 * HOUR_MS,
            lastUsedAgoMs: 2 * HOUR_MS,
        },
        {
            id: "00000000-0000-4000-8000-0000000000a2",
            userAgent: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
            clientIp: "198.51.100.7",
            trusted: false,
            signedInAgoMs: 26 * HOUR_MS,
            lastUsedAgoMs: 26 * HOUR_MS,
        },
    ];
}

/** When the mock access token was issued (its expiry minus 15 min); 0 for anything else. */
export function accessTokenIssuedAt(accessToken?: string): number {
    if (!accessToken?.startsWith(ACCESS_PREFIX)) return 0;
    return readAccessToken(accessToken).expiresAt - ACCESS_TOKEN_TTL_MS;
}

type SessionResource = { type: "sessions"; id: string; attributes: DeviceSessionAttributes };

/** One `sessions` resource as `GET /api/me/sessions` lists it; an untrusted session ends 7 days after sign-in. */
export function sessionResource(
    id: string,
    device: { userAgent: string; clientIp: string; trusted: boolean; signedInAt: number; lastUsedAt: number },
    current: boolean
): SessionResource {
    return {
        type: "sessions",
        id,
        attributes: {
            user_agent: device.userAgent,
            client_ip: device.clientIp,
            trusted: device.trusted,
            created_at: new Date(device.signedInAt).toISOString(),
            last_used_at: new Date(device.lastUsedAt).toISOString(),
            expires_at: device.trusted ? null : new Date(device.signedInAt + SESSION_TTL_MS).toISOString(),
            current,
        },
    };
}
