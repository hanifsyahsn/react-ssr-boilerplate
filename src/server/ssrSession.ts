import type { Request } from "express";
import { ACCOUNT_INACTIVE, JSON_API, TERMINAL_SESSION_CODES, UNAUTHORIZED } from "../service/session";
import type { User, UserAttributes } from "../types/auth";
import type { JsonApiDataResponse, JsonApiErrorResponse } from "../types/jsonApi";

/**
 * What the server knows about the visitor before the first render. A guest whose
 * account was deactivated carries the backend's message for the login page.
 * "expired": the access token ran out but the session may be alive; a page
 * navigation resumes it on the server (AD-25, resumeSession.ts).
 */
export type SsrSession =
    { kind: "guest"; notice?: string } | { kind: "user"; user: User } | { kind: "expired" } | { kind: "checking" };

export interface MeResponse {
    status: number;
    body: unknown;
}

/** Calls `GET /api/me` for the current page request; throws on a network error or timeout. */
export type MeFetcher = () => Promise<MeResponse>;

function toUser(body: unknown): User | null {
    const data = (body as Partial<JsonApiDataResponse<UserAttributes>> | null)?.data;
    if (!data?.id || !data.attributes) return null;
    const { email, name, role } = data.attributes;
    return { id: data.id, email, name, role };
}

/**
 * Backend contract (docs/API.md, "How a session works"): the access cookie
 * lives as long as the session, the token inside only 15 minutes, and the SSR
 * server never sees the refresh cookie (scoped to /api/auth). So:
 * - no access cookie → guest;
 * - `/me` 200 → the user;
 * - `/me` 401 `session_expired` / `session_ended` / `account_inactive` → guest
 *   (the session can't come back);
 * - `/me` 401 `unauthorized` (the token inside expired, the session may be
 *   alive) → expired: the page resumes it through /api/auth/resume;
 * - anything else (a 5xx, a timeout, an unexpected answer) → checking: the
 *   browser holds the refresh cookie and decides. A backend hiccup never logs
 *   a signed-in user out. The page still looks fine then, so `onFailure` is told.
 */
export async function resolveSsrSession(
    accessToken: string | undefined,
    fetchMe: MeFetcher,
    onFailure: (status?: number, err?: unknown) => void = () => {}
): Promise<SsrSession> {
    if (!accessToken) return { kind: "guest" };

    let res: MeResponse;
    try {
        res = await fetchMe();
    } catch (err) {
        onFailure(undefined, err);
        return { kind: "checking" };
    }

    if (res.status === 200) {
        const user = toUser(res.body);
        if (user) return { kind: "user", user };
        onFailure(res.status);
        return { kind: "checking" };
    }

    const error = (res.body as Partial<JsonApiErrorResponse> | null)?.errors?.[0];
    if (res.status === 401 && error?.code && TERMINAL_SESSION_CODES.has(error.code)) {
        // Same notice as the client sets for this code (src/service/api.ts).
        return error.code === ACCOUNT_INACTIVE
            ? { kind: "guest", notice: error.detail || error.title }
            : { kind: "guest" };
    }
    if (res.status === 401 && error?.code === UNAUTHORIZED) return { kind: "expired" };
    onFailure(res.status);
    return { kind: "checking" };
}

export interface ForwardedRequest {
    cookie?: string;
    /** The X-Forwarded-For chain to send, from `forwardedFor(req)`. */
    forwardedFor?: string;
    userAgent?: string;
    /** This request's id (AD-43): the backend keeps it, so both logs carry the same one. */
    requestId?: string;
}

/**
 * X-Forwarded-For for a call the server itself makes to the backend: the
 * incoming chain (set by nginx or another proxy in front) plus the address that
 * connected to us, joined like the /api proxy's `xfwd`. Not `req.ip`: without
 * Express `trust proxy` that is only the last hop (behind nginx + Docker, the
 * Docker gateway), and replacing the chain with it made the backend record the
 * gateway as the visitor's IP. The backend reads the chain right to left and
 * skips its TRUSTED_PROXIES, so a forged left part from the visitor is harmless.
 */
export function forwardedFor(req: Pick<Request, "get" | "socket">): string {
    return [req.get("x-forwarded-for"), req.socket?.remoteAddress].filter(Boolean).join(", ");
}

/** How long the server waits for the backend on a page request (`/me`, resume's refresh). */
export const SSR_ME_TIMEOUT_MS = 3000;

/** Headers of a call the server makes to the backend for a visitor. No Origin, so the backend's origin check doesn't apply. */
export function visitorHeaders(req: ForwardedRequest): Record<string, string> {
    const headers: Record<string, string> = { Accept: JSON_API };
    if (req.cookie) headers.Cookie = req.cookie;
    if (req.forwardedFor) headers["X-Forwarded-For"] = req.forwardedFor;
    if (req.userAgent) headers["User-Agent"] = req.userAgent;
    if (req.requestId) headers["X-Request-ID"] = req.requestId;
    return headers;
}

/**
 * `GET {apiBaseUrl}/api/me` on behalf of the visitor: forwards their cookies,
 * X-Forwarded-For chain (see `forwardedFor`; the backend honours it only from
 * its TRUSTED_PROXIES) and User-Agent.
 */
export function backendMeFetcher(apiBaseUrl: string, req: ForwardedRequest, timeoutMs = SSR_ME_TIMEOUT_MS): MeFetcher {
    return async () => {
        const res = await fetch(`${apiBaseUrl.replace(/\/+$/, "")}/api/me`, {
            headers: visitorHeaders(req),
            redirect: "manual", // the backend's routes don't redirect; the visitor's cookies go nowhere else
            signal: AbortSignal.timeout(timeoutMs),
        });
        const body: unknown = await res.json().catch(() => null);
        return { status: res.status, body };
    };
}
