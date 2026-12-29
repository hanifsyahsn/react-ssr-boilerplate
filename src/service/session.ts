import axios from "axios";
import type { JsonApiErrorObject, JsonApiErrorResponse } from "../types/jsonApi";

// Session contract with the backend (its docs/API.md: "How a session works",
// "Error code reference"). Shared by the browser API client and the SSR server.

export const ACCESS_COOKIE = "app-access-token";
export const REFRESH_COOKIE = "app-refresh-token";
export const JSON_API = "application/vnd.api+json";

/** 401: access token missing / bad / expired. Refresh once, then retry the call. */
export const UNAUTHORIZED = "unauthorized";
/** Refresh only: another tab rotated the token < 10 s ago; the session is alive. Retry the call once. */
export const REFRESH_SUPERSEDED = "refresh_superseded";
/** 401 codes after which the session can never come back: go to login, never retry. */
export const TERMINAL_SESSION_CODES: ReadonlySet<string> = new Set([
    "session_expired",
    "session_ended",
    "account_inactive",
]);
export const ACCOUNT_INACTIVE = "account_inactive";

/** Login page `?reason=` after a password reset from an email link (FE only, never a backend code). */
export const PASSWORD_RESET = "password_reset";
/** Shown on the login page after a password reset: the backend ended every session of the account. */
export const PASSWORD_RESET_NOTICE = "Your password was changed. Sign in with your new password.";

/**
 * `?reason=` on the login page: only these show a notice, with this fixed text (never words from the URL).
 * Shared by the server (first render) and the client (navigating there after a reset).
 */
export const LOGIN_REASON_NOTICES: ReadonlyMap<string, string> = new Map([
    [ACCOUNT_INACTIVE, "Your account is no longer active."],
    [PASSWORD_RESET, PASSWORD_RESET_NOTICE],
]);

/** Notices that are good news (shown as information, not as an error). */
export const INFO_NOTICES: ReadonlySet<string> = new Set([PASSWORD_RESET_NOTICE]);

/** Login step 2 (AD-26): the code was wrong, the challenge is still alive. Let the user type again. */
export const WRONG_CODE = "wrong_code";
/** Login step 2 (AD-26): the challenge is dead (expired, used, newer login, password reset, 5 wrong codes). */
export const INVALID_CHALLENGE = "invalid_challenge";
/** Resend (AD-26): no more codes for this login; the last one still works until it expires. */
export const RESEND_LIMIT_REACHED = "resend_limit_reached";

/** Shown after a password change (this device stays signed in, the backend signed every other one out). */
export const PASSWORD_CHANGED =
    "Your password was changed. You're still signed in here; other devices were signed out.";

/** Reset password / verify email: the link's token is unknown, already used or expired. Ask for a new link. */
export const INVALID_TOKEN = "invalid_token";
/** The backend's text for a dead emailed link, also shown when a link page is opened without a token. */
export const INVALID_LINK = "This link is invalid or has expired. Ask for a new one.";

/** First JSON:API error object of a failed axios call, if the body has one. */
export function firstApiError(err: unknown): JsonApiErrorObject | undefined {
    if (axios.isAxiosError<JsonApiErrorResponse>(err)) {
        return err.response?.data?.errors?.[0];
    }
    return undefined;
}
