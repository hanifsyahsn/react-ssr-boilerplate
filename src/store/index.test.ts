import { describe, expect, it, vi } from "vitest";
import * as authApi from "../service/authApi";
import {
    createStore,
    fetchAbout,
    fetchError,
    loginThunk,
    logoutThunk,
    checkSessionThunk,
    sessionEnded,
    setAuthChecking,
    setAuthUnauthenticated,
    setAuthUser,
} from "./index";
import { AuthEnums } from "../enums/auth";
import { TEST_USER, makeStore, authenticated, checking } from "../test/render";

describe("store: initial state", () => {
    it("starts with auth CHECKING, no user, empty data and no error", () => {
        expect(createStore().getState().data).toEqual({
            items: [],
            about: {},
            auth: { user: null, status: AuthEnums.CHECKING },
            authNotice: null,
            error: null,
        });
    });

    it("uses the preloaded state when given one (client hydration from the server)", () => {
        const store = makeStore({ about: { title: "from server" }, ...authenticated });
        expect(store.getState().data.about).toEqual({ title: "from server" });
        expect(store.getState().data.auth.user).toEqual(TEST_USER);
    });

    it("gives every createStore() call its own state, so server requests never share data", () => {
        const a = createStore();
        const b = createStore();
        a.dispatch(setAuthUser({ user: TEST_USER }));
        expect(b.getState().data.auth.status).toBe(AuthEnums.CHECKING);
    });
});

describe("store: reducers", () => {
    it("setAuthUser stores the user and marks the session AUTHENTICATED", () => {
        const store = createStore();
        store.dispatch(setAuthUser({ user: TEST_USER }));
        expect(store.getState().data.auth).toEqual({ user: TEST_USER, status: AuthEnums.AUTHENTICATED });
    });

    it("setAuthUnauthenticated clears the user and marks the session UNAUTHENTICATED", () => {
        const store = makeStore(authenticated);
        store.dispatch(setAuthUnauthenticated());
        expect(store.getState().data.auth).toEqual({ user: null, status: AuthEnums.UNAUTHENTICATED });
    });

    it("setAuthUnauthenticated (logout, failed login) drops an old 'why you were logged out' notice", () => {
        const store = makeStore({ authNotice: "Your account is no longer active." });
        store.dispatch(setAuthUnauthenticated());
        expect(store.getState().data.authNotice).toBeNull();
    });

    it("setAuthChecking puts the session back into CHECKING", () => {
        const store = makeStore();
        store.dispatch(setAuthChecking());
        expect(store.getState().data.auth.status).toBe(AuthEnums.CHECKING);
    });

    it("fetchAbout replaces the about data", () => {
        const store = makeStore({ about: { old: true } });
        store.dispatch(fetchAbout({ about: { title: "new" } }));
        expect(store.getState().data.about).toEqual({ title: "new" });
    });

    it("fetchError records the error message", () => {
        const store = createStore();
        store.dispatch(fetchError({ error: "boom" }));
        expect(store.getState().data.error).toBe("boom");
    });
});

describe("loginThunk", () => {
    it("logs in, stores the account the login answered with and marks the session AUTHENTICATED", async () => {
        const login = vi.spyOn(authApi, "login").mockResolvedValue(TEST_USER);
        const fetchMe = vi.spyOn(authApi, "fetchMe");
        const store = createStore();

        const result = await store.dispatch(loginThunk({ email: "a@b.c", password: "pw" }));

        expect(login).toHaveBeenCalledWith({ email: "a@b.c", password: "pw" });
        expect(fetchMe).not.toHaveBeenCalled(); // the login response already carries the account
        expect(loginThunk.fulfilled.match(result)).toBe(true);
        expect(result.payload).toEqual(TEST_USER);
        expect(store.getState().data.auth).toEqual({ user: TEST_USER, status: AuthEnums.AUTHENTICATED });
    });

    it("clears the 'why you were logged out' notice once the user logs in again", async () => {
        vi.spyOn(authApi, "login").mockResolvedValue(TEST_USER);
        const store = makeStore({ authNotice: "Your account is no longer active." });

        await store.dispatch(loginThunk({ email: "a@b.c", password: "pw" }));

        expect(store.getState().data.authNotice).toBeNull();
    });

    it("rejects with the API error message and marks the session UNAUTHENTICATED when login fails", async () => {
        vi.spyOn(authApi, "login").mockRejectedValue(new Error("The email or password is incorrect."));
        const store = makeStore(authenticated);

        const result = await store.dispatch(loginThunk({ email: "x", password: "y" }));

        expect(loginThunk.rejected.match(result)).toBe(true);
        expect(result.payload).toBe("The email or password is incorrect.");
        expect(store.getState().data.auth.status).toBe(AuthEnums.UNAUTHENTICATED);
    });

    it("falls back to 'Login failed' when the failure is not an Error", async () => {
        vi.spyOn(authApi, "login").mockRejectedValue("weird");
        const result = await createStore().dispatch(loginThunk({ email: "x", password: "y" }));
        expect(result.payload).toBe("Login failed");
    });
});

describe("logoutThunk", () => {
    it("calls the logout API and marks the session UNAUTHENTICATED", async () => {
        const logout = vi.spyOn(authApi, "logout").mockResolvedValue();
        const store = makeStore(authenticated);

        await store.dispatch(logoutThunk());

        expect(logout).toHaveBeenCalled();
        expect(store.getState().data.auth).toEqual({ user: null, status: AuthEnums.UNAUTHENTICATED });
    });

    it("still logs the user out locally when the logout API fails", async () => {
        vi.spyOn(authApi, "logout").mockRejectedValue(new Error("network down"));
        const store = makeStore(authenticated);

        const result = await store.dispatch(logoutThunk());

        expect(logoutThunk.fulfilled.match(result)).toBe(true);
        expect(store.getState().data.auth.status).toBe(AuthEnums.UNAUTHENTICATED);
    });
});

describe("sessionEnded", () => {
    it("logs the user out and keeps the reason to show on the login page", () => {
        const store = makeStore(authenticated);
        store.dispatch(sessionEnded({ notice: "Your account is no longer active." }));
        expect(store.getState().data.auth).toEqual({ user: null, status: AuthEnums.UNAUTHENTICATED });
        expect(store.getState().data.authNotice).toBe("Your account is no longer active.");
    });
});

describe("checkSessionThunk (server rendered CHECKING)", () => {
    it("loads the user from `me` and marks the session AUTHENTICATED", async () => {
        vi.spyOn(authApi, "fetchMe").mockResolvedValue(TEST_USER);
        const store = makeStore(checking);

        const result = await store.dispatch(checkSessionThunk());

        expect(result.payload).toEqual(TEST_USER);
        expect(store.getState().data.auth).toEqual({ user: TEST_USER, status: AuthEnums.AUTHENTICATED });
    });

    it("leaves the user logged out when the check fails", async () => {
        vi.spyOn(authApi, "fetchMe").mockRejectedValue(new Error("Failed to load current user"));
        const store = makeStore(checking);

        const result = await store.dispatch(checkSessionThunk());

        expect(checkSessionThunk.rejected.match(result)).toBe(true);
        expect(result.payload).toBe("Failed to load current user");
        expect(store.getState().data.auth).toEqual({ user: null, status: AuthEnums.UNAUTHENTICATED });
    });

    it("keeps the notice when the API client already ended the session during the check", async () => {
        const store = makeStore(checking);
        vi.spyOn(authApi, "fetchMe").mockImplementation(async () => {
            store.dispatch(sessionEnded({ notice: "Your account is no longer active." }));
            throw new Error("Your account is no longer active.");
        });

        await store.dispatch(checkSessionThunk());

        expect(store.getState().data.auth.status).toBe(AuthEnums.UNAUTHENTICATED);
        expect(store.getState().data.authNotice).toBe("Your account is no longer active.");
    });

    it("falls back to 'Session check failed' when the failure is not an Error", async () => {
        vi.spyOn(authApi, "fetchMe").mockRejectedValue(undefined);
        const result = await makeStore(checking).dispatch(checkSessionThunk());
        expect(result.payload).toBe("Session check failed");
    });
});
