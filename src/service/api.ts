import axios, { type AxiosError, type CreateAxiosDefaults, type InternalAxiosRequestConfig } from "axios";
import { storeRef } from "../store/storeRef";
import { sessionEnded } from "../store";
import type { JsonApiErrorObject } from "../types/jsonApi";
import {
    ACCOUNT_INACTIVE,
    JSON_API,
    REFRESH_SUPERSEDED,
    TERMINAL_SESSION_CODES,
    UNAUTHORIZED,
    firstApiError,
} from "./session";

/**
 * No call may wait for good: a refresh that never ends would also hold the lock every other tab waits for. Longer than
 * the server's own limit on the backend (`BACKEND_TIMEOUT_MS`), whose answer says more. It counts the whole call, so an
 * upload that may take longer passes its own `timeout`.
 */
export const API_TIMEOUT_MS = 40_000;

const config: CreateAxiosDefaults = {
    baseURL: "/api",
    withCredentials: true,
    timeout: API_TIMEOUT_MS,
    // The backend speaks JSON:API only: a body sent as anything else is a 415.
    headers: { Accept: JSON_API, "Content-Type": JSON_API },
};

const api = axios.create(config);

// No interceptors: used for the refresh itself and the "did another tab
// already refresh?" check, so a 401 there can never start another refresh.
const raw = axios.create(config);

export default api;

interface RetryableRequestConfig extends InternalAxiosRequestConfig {
    _retry?: boolean;
}

/** A 401 from these is about the credentials or the refresh itself, never an expired access token. */
const AUTH_ENDPOINTS = [
    "/auth/login",
    "/auth/login-otp-verifications",
    "/auth/login-otp-resends",
    "/auth/register",
    "/auth/email-verifications",
    "/auth/password-reset-requests",
    "/auth/password-resets",
    "/auth/refresh",
    "/auth/logout",
];

/** By path only: a query may mention one of them (`?next=/auth/login`). */
const isAuthEndpoint = (url: string) => AUTH_ENDPOINTS.includes(url.split(/[?#]/)[0]);

export const REFRESH_LOCK = "app-auth-refresh";

type RefreshOutcome =
    | { kind: "refreshed" }
    | { kind: "superseded" }
    | { kind: "terminal"; error: JsonApiErrorObject }
    | { kind: "failed" };

async function runRefresh(checkFirst: boolean): Promise<RefreshOutcome> {
    if (checkFirst) {
        // We waited for another tab's refresh: its new cookies may already work.
        try {
            await raw.get("/me");
            return { kind: "refreshed" };
        } catch (err) {
            const error = firstApiError(err);
            if (error?.code && TERMINAL_SESSION_CODES.has(error.code)) {
                return { kind: "terminal", error };
            }
        }
    }

    try {
        await raw.post("/auth/refresh");
        return { kind: "refreshed" };
    } catch (err) {
        const error = firstApiError(err);
        if (error?.code === REFRESH_SUPERSEDED) return { kind: "superseded" };
        if (error?.code && TERMINAL_SESSION_CODES.has(error.code)) return { kind: "terminal", error };
        return { kind: "failed" }; // e.g. a 500 or the network: the session may still be fine
    }
}

/**
 * One refresh at a time, across tabs when the browser has Web Locks: a tab that
 * gets the lock at once refreshes; a tab that had to wait first checks `/me`,
 * because the tab before it has probably refreshed already. Without Web Locks
 * it is one refresh per tab, and the backend's `refresh_superseded` covers the race.
 * The same when the browser has them but refuses (a sandboxed iframe): runRefresh never
 * rejects, so a rejection here is always the lock's.
 */
function refreshAcrossTabs(): Promise<RefreshOutcome> {
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    if (!locks?.request) return runRefresh(false);

    return locks
        .request(REFRESH_LOCK, { ifAvailable: true }, (lock) =>
            lock ? runRefresh(false) : locks.request(REFRESH_LOCK, () => runRefresh(true))
        )
        .catch(() => runRefresh(false));
}

let inFlight: Promise<RefreshOutcome> | null = null;

/** Requests that hit a 401 at the same time share one refresh. */
function refreshOnce(): Promise<RefreshOutcome> {
    if (!inFlight) {
        inFlight = refreshAcrossTabs().finally(() => {
            inFlight = null;
        });
    }
    return inFlight;
}

function endSession(error: JsonApiErrorObject): void {
    const notice = error.code === ACCOUNT_INACTIVE ? (error.detail || error.title) : null;
    storeRef?.dispatch(sessionEnded({ notice }));
}

api.interceptors.response.use(
    (res) => res,
    async (error: AxiosError) => {
        const original = error.config as RetryableRequestConfig | undefined;
        const url = original?.url ?? "";

        if (!original || error.response?.status !== 401 || isAuthEndpoint(url)) {
            return Promise.reject(error);
        }

        const apiError = firstApiError(error);
        const code = apiError?.code;

        // The session is gone (signed out elsewhere, account deactivated): login, no retry.
        if (apiError && code && TERMINAL_SESSION_CODES.has(code)) {
            endSession(apiError);
            return Promise.reject(error);
        }

        // Only an expired access token is worth a refresh, and only once per request:
        // never a refresh loop.
        if (code !== UNAUTHORIZED || original._retry) {
            return Promise.reject(error);
        }
        original._retry = true;

        const outcome = await refreshOnce();
        if (outcome.kind === "refreshed" || outcome.kind === "superseded") {
            return api(original);
        }
        if (outcome.kind === "terminal") {
            endSession(outcome.error);
        }
        return Promise.reject(error);
    }
);
