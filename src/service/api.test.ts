import { beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import api, { REFRESH_LOCK } from "./api";
import { setStore } from "../store/storeRef";
import { AuthEnums } from "../enums/auth";
import { API, apiError, meResponse, server, setupMswServer } from "../test/mswServer";
import { authenticated, makeStore } from "../test/render";

setupMswServer();

/** Counts calls per endpoint so tests can assert retries and refreshes. */
function track() {
    const calls: Record<string, number> = {};
    server.events.on("request:start", ({ request }) => {
        const key = `${request.method} ${new URL(request.url).pathname}`;
        calls[key] = (calls[key] ?? 0) + 1;
    });
    return calls;
}

/** `/things` answers 401 `unauthorized` first, then 200: an access token that a refresh fixes. */
function expiredThenOk() {
    let attempts = 0;
    server.use(
        http.get(`${API}/things`, () => {
            attempts += 1;
            return attempts === 1 ? apiError(401, "unauthorized") : HttpResponse.json({ ok: "after refresh" });
        })
    );
}

function loggedInStore() {
    const store = makeStore(authenticated);
    setStore(store);
    return store;
}

beforeEach(() => {
    server.events.removeAllListeners();
});

describe("api client", () => {
    it("sends requests to /api with credentials (cookies) and the JSON:API media type", async () => {
        let seen: { accept: string | null; contentType: string | null; body: unknown } | undefined;
        server.use(
            http.post(`${API}/things`, async ({ request }) => {
                seen = {
                    accept: request.headers.get("accept"),
                    contentType: request.headers.get("content-type"),
                    body: await request.json(),
                };
                return HttpResponse.json({ ok: true });
            })
        );

        const res = await api.post("/things", { data: { type: "things" } });

        expect(res.config.baseURL).toBe("/api");
        expect(res.config.withCredentials).toBe(true);
        expect(seen).toEqual({
            accept: "application/vnd.api+json",
            contentType: "application/vnd.api+json",
            body: { data: { type: "things" } },
        });
    });

    it("passes non-401 errors straight through without refreshing", async () => {
        const calls = track();
        server.use(http.get(`${API}/things`, () => new HttpResponse(null, { status: 500 })));

        await expect(api.get("/things")).rejects.toMatchObject({ response: { status: 500 } });
        expect(calls["POST /api/auth/refresh"]).toBeUndefined();
    });

    it("rejects a network error (no response) without refreshing", async () => {
        const calls = track();
        server.use(http.get(`${API}/things`, () => HttpResponse.error()));

        await expect(api.get("/things")).rejects.toThrow();
        expect(calls["POST /api/auth/refresh"]).toBeUndefined();
    });
});

describe("api client: 401 unauthorized (expired access token)", () => {
    it("refreshes the session once and retries the original request", async () => {
        const calls = track();
        expiredThenOk();

        const res = await api.get("/things");

        expect(res.data).toEqual({ ok: "after refresh" });
        expect(calls["POST /api/auth/refresh"]).toBe(1);
        expect(calls["GET /api/things"]).toBe(2);
    });

    it("shares one refresh between requests that hit the 401 at the same time", async () => {
        const calls = track();
        const refreshed = new Set<string>();
        // The refresh answers once all three had their 401: MSW may hold one back until the others are done.
        let allExpired = () => {};
        const expired = new Promise<void>((resolve) => {
            allExpired = resolve;
        });
        server.use(
            http.get(`${API}/things/:id`, ({ params }) => {
                const id = String(params.id);
                if (refreshed.has(id)) return HttpResponse.json({ id });
                refreshed.add(id);
                if (refreshed.size === 3) allExpired();
                return apiError(401, "unauthorized");
            }),
            http.post(`${API}/auth/refresh`, async () => {
                await expired;
                return HttpResponse.json({ meta: {} });
            })
        );

        const results = await Promise.all([api.get("/things/a"), api.get("/things/b"), api.get("/things/c")]);

        expect(results.map((r) => r.data.id)).toEqual(["a", "b", "c"]);
        expect(calls["POST /api/auth/refresh"]).toBe(1);
    });

    it("does not loop: a request that is still 401 after the refresh is rejected", async () => {
        const calls = track();
        server.use(http.get(`${API}/things`, () => apiError(401, "unauthorized")));

        await expect(api.get("/things")).rejects.toMatchObject({ response: { status: 401 } });
        expect(calls["POST /api/auth/refresh"]).toBe(1);
        expect(calls["GET /api/things"]).toBe(2);
    });

    it("refresh_superseded (another tab just refreshed): retries the request once, without refreshing again", async () => {
        const calls = track();
        const store = loggedInStore();
        expiredThenOk();
        server.use(http.post(`${API}/auth/refresh`, () => apiError(401, "refresh_superseded")));

        const res = await api.get("/things");

        expect(res.data).toEqual({ ok: "after refresh" });
        expect(calls["POST /api/auth/refresh"]).toBe(1);
        expect(calls["GET /api/things"]).toBe(2);
        expect(store.getState().data.auth.status).toBe(AuthEnums.AUTHENTICATED);
    });

    it("refresh_superseded, then still 401: rejects without looping, and keeps the user logged in", async () => {
        const calls = track();
        const store = loggedInStore();
        server.use(
            http.get(`${API}/things`, () => apiError(401, "unauthorized")),
            http.post(`${API}/auth/refresh`, () => apiError(401, "refresh_superseded"))
        );

        await expect(api.get("/things")).rejects.toMatchObject({ response: { status: 401 } });

        expect(calls["POST /api/auth/refresh"]).toBe(1);
        expect(calls["GET /api/things"]).toBe(2);
        expect(store.getState().data.auth.status).toBe(AuthEnums.AUTHENTICATED);
    });

    it.each(["session_expired", "session_ended"])(
        "refresh answers %s: logs the user out (to the login page), no retry, no notice",
        async (code) => {
            const calls = track();
            const store = loggedInStore();
            server.use(
                http.get(`${API}/things`, () => apiError(401, "unauthorized")),
                http.post(`${API}/auth/refresh`, () => apiError(401, code, "Please log in again."))
            );

            await expect(api.get("/things")).rejects.toMatchObject({ response: { status: 401 } });

            expect(calls["GET /api/things"]).toBe(1);
            expect(store.getState().data.auth).toEqual({ user: null, status: AuthEnums.UNAUTHENTICATED });
            expect(store.getState().data.authNotice).toBeNull();
        }
    );

    it("refresh answers account_inactive: logs the user out and keeps the backend's message for the login page", async () => {
        const store = loggedInStore();
        server.use(
            http.get(`${API}/things`, () => apiError(401, "unauthorized")),
            http.post(`${API}/auth/refresh`, () =>
                apiError(401, "account_inactive", "Your account is no longer active.")
            )
        );

        await expect(api.get("/things")).rejects.toMatchObject({ response: { status: 401 } });

        expect(store.getState().data.auth.status).toBe(AuthEnums.UNAUTHENTICATED);
        expect(store.getState().data.authNotice).toBe("Your account is no longer active.");
    });

    it("a refresh that fails with a 500 rejects the request but keeps the user logged in", async () => {
        const store = loggedInStore();
        server.use(
            http.get(`${API}/things`, () => apiError(401, "unauthorized")),
            http.post(`${API}/auth/refresh`, () => new HttpResponse(null, { status: 500 }))
        );

        await expect(api.get("/things")).rejects.toMatchObject({ response: { status: 401 } });
        expect(store.getState().data.auth.status).toBe(AuthEnums.AUTHENTICATED);
    });

    it("a refresh that never reaches the server (offline) rejects the request but keeps the user logged in", async () => {
        const calls = track();
        const store = loggedInStore();
        server.use(
            http.get(`${API}/things`, () => apiError(401, "unauthorized")),
            http.post(`${API}/auth/refresh`, () => HttpResponse.error())
        );

        await expect(api.get("/things")).rejects.toMatchObject({ response: { status: 401 } });

        expect(calls["GET /api/things"]).toBe(1);
        expect(store.getState().data.auth.status).toBe(AuthEnums.AUTHENTICATED);
    });

    it("refreshes for a request whose query only mentions a login path", async () => {
        const calls = track();
        expiredThenOk();

        const res = await api.get("/things?next=/auth/login");

        expect(res.data).toEqual({ ok: "after refresh" });
        expect(calls["POST /api/auth/refresh"]).toBe(1);
    });
});

describe("api client: 401 that ends the session on any request", () => {
    it("session_ended (signed out from another device): logs out at once, without a refresh", async () => {
        const calls = track();
        const store = loggedInStore();
        server.use(http.get(`${API}/things`, () => apiError(401, "session_ended", "Your session has ended.")));

        await expect(api.get("/things")).rejects.toMatchObject({ response: { status: 401 } });

        expect(calls["POST /api/auth/refresh"]).toBeUndefined();
        expect(store.getState().data.auth.status).toBe(AuthEnums.UNAUTHENTICATED);
        expect(store.getState().data.authNotice).toBeNull();
    });

    it("account_inactive: logs out at once with the backend's message, without a refresh", async () => {
        const calls = track();
        const store = loggedInStore();
        server.use(
            http.get(`${API}/things`, () => apiError(401, "account_inactive", "Your account is no longer active."))
        );

        await expect(api.get("/things")).rejects.toMatchObject({ response: { status: 401 } });

        expect(calls["POST /api/auth/refresh"]).toBeUndefined();
        expect(store.getState().data.authNotice).toBe("Your account is no longer active.");
    });

    it.each([
        ["no detail", {}],
        ["an empty detail", { detail: "" }],
    ])("falls back to the error title when account_inactive has %s", async (_case, detail) => {
        const store = loggedInStore();
        server.use(
            http.get(`${API}/things`, () =>
                HttpResponse.json(
                    { errors: [{ status: "401", code: "account_inactive", title: "Account inactive", ...detail }] },
                    { status: 401 }
                )
            )
        );

        await expect(api.get("/things")).rejects.toBeDefined();
        expect(store.getState().data.authNotice).toBe("Account inactive");
    });

    it("a 401 without a known code is rejected as-is: no refresh, no logout", async () => {
        const calls = track();
        const store = loggedInStore();
        server.use(http.get(`${API}/things`, () => new HttpResponse(null, { status: 401 })));

        await expect(api.get("/things")).rejects.toMatchObject({ response: { status: 401 } });

        expect(calls["POST /api/auth/refresh"]).toBeUndefined();
        expect(store.getState().data.auth.status).toBe(AuthEnums.AUTHENTICATED);
    });

    it.each([
        "/auth/login",
        "/auth/login?fields[login-challenges]=email_masked",
        "/auth/register",
        "/auth/refresh",
        "/auth/logout",
    ])("never refreshes for a 401 from %s (a wrong password is not an expired session)", async (path) => {
        const calls = track();
        server.use(http.post(`${API}${path.split("?")[0]}`, () => apiError(401, "unauthorized")));

        await expect(api.post(path)).rejects.toMatchObject({ response: { status: 401 } });
        expect(calls["POST /api/auth/refresh"] ?? 0).toBe(path === "/auth/refresh" ? 1 : 0);
    });
});

describe("api client: one refresh across tabs (Web Locks)", () => {
    /** Fake navigator.locks: `busy` = another tab holds the lock, so `ifAvailable` gets null and we wait. */
    function stubLocks(busy: boolean) {
        const names: string[] = [];
        const request = vi.fn(
            (name: string, optionsOrCallback: unknown, maybeCallback?: (lock: unknown) => unknown) => {
                names.push(name);
                const callback = (maybeCallback ?? optionsOrCallback) as (lock: unknown) => unknown;
                const ifAvailable = (optionsOrCallback as { ifAvailable?: boolean }).ifAvailable === true;
                return Promise.resolve(callback(ifAvailable && busy ? null : { name }));
            }
        );
        vi.stubGlobal("navigator", { ...navigator, locks: { request } });
        return names;
    }

    it("with the lock free, refreshes at once (no extra /me check)", async () => {
        const names = stubLocks(false);
        const calls = track();
        expiredThenOk();

        await api.get("/things");

        expect(names).toEqual([REFRESH_LOCK]);
        expect(calls["GET /api/me"]).toBeUndefined();
        expect(calls["POST /api/auth/refresh"]).toBe(1);
    });

    it("refreshes without the lock when the browser refuses Web Locks (a sandboxed iframe)", async () => {
        const request = vi.fn(() => Promise.reject(new DOMException("denied", "SecurityError")));
        vi.stubGlobal("navigator", { ...navigator, locks: { request } });
        const calls = track();
        expiredThenOk();

        const res = await api.get("/things");

        expect(request).toHaveBeenCalledTimes(1);
        expect(res.data).toEqual({ ok: "after refresh" });
        expect(calls["POST /api/auth/refresh"]).toBe(1);
    });

    it("after waiting for another tab's refresh, checks /me first and skips its own refresh when the new cookies work", async () => {
        stubLocks(true);
        const calls = track();
        expiredThenOk();
        server.use(http.get(`${API}/me`, () => meResponse()));

        const res = await api.get("/things");

        expect(res.data).toEqual({ ok: "after refresh" });
        expect(calls["GET /api/me"]).toBe(1);
        expect(calls["POST /api/auth/refresh"]).toBeUndefined();
    });

    it("after waiting, refreshes itself when /me is still 401 unauthorized", async () => {
        stubLocks(true);
        const calls = track();
        expiredThenOk();
        server.use(http.get(`${API}/me`, () => apiError(401, "unauthorized")));

        await api.get("/things");

        expect(calls["GET /api/me"]).toBe(1);
        expect(calls["POST /api/auth/refresh"]).toBe(1);
    });

    it("after waiting, logs out without refreshing when /me says the session ended", async () => {
        stubLocks(true);
        const calls = track();
        const store = loggedInStore();
        server.use(
            http.get(`${API}/things`, () => apiError(401, "unauthorized")),
            http.get(`${API}/me`, () => apiError(401, "session_ended"))
        );

        await expect(api.get("/things")).rejects.toBeDefined();

        expect(calls["POST /api/auth/refresh"]).toBeUndefined();
        expect(store.getState().data.auth.status).toBe(AuthEnums.UNAUTHENTICATED);
    });
});
