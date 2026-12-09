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

/** Login step 2 (AD-26): the code was wrong, the challenge is still alive. Let the user type again. */
export const WRONG_CODE = "wrong_code";
/** Login step 2 (AD-26): the challenge is dead (expired, used, newer login, password reset, 5 wrong codes). */
export const INVALID_CHALLENGE = "invalid_challenge";
/** Resend (AD-26): no more codes for this login; the last one still works until it expires. */
export const RESEND_LIMIT_REACHED = "resend_limit_reached";

/** First JSON:API error object of a failed axios call, if the body has one. */
export function firstApiError(err: unknown): JsonApiErrorObject | undefined {
    if (axios.isAxiosError<JsonApiErrorResponse>(err)) {
        return err.response?.data?.errors?.[0];
    }
    return undefined;
}
