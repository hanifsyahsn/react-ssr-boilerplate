import { describe, expect, it, vi } from "vitest";
import * as authApi from "../service/authApi";
import { JsonApiError, NetworkError } from "../service/jsonApi";
import {
    createStore,
    EXPIRED_SIGN_IN,
    loginChallengeCleared,
    loginChallengeReceived,
    loginThunk,
    logoutThunk,
    pageDataKept,
    pageMissing,
    resendLoginCodeThunk,
    verifyLoginCodeThunk,
    checkSessionThunk,
    sessionEnded,
    setAuthChecking,
    setAuthUnauthenticated,
    setAuthUser,
} from "./index";
import { AuthEnums } from "../enums/auth";
import { TEST_USER, makeStore, authenticated, checkFailed, checking } from "../test/render";

/** What authApi throws when the backend answers with an error (AD-16). */
function backendError(detail: string, code: string, retryAfterSeconds?: number): JsonApiError {
    return new JsonApiError(422, [{ status: "422", code, title: "Unprocessable Entity", detail }], {
        retryAfterSeconds,
    });
}

describe("store: initial state", () => {
    it("starts with auth CHECKING, no user, and no page data", () => {
        expect(createStore().getState().data).toEqual({
            pageData: {},
            pageDataOf: null,
            missingPage: null,
            auth: { user: null, status: AuthEnums.CHECKING },
            authNotice: null,
            loginChallenge: null,
        });
    });

    it("uses the preloaded state when given one (client hydration from the server)", () => {
        const store = makeStore({ pageData: { note: "from server" }, ...authenticated });
        expect(store.getState().data.pageData).toEqual({ note: "from server" });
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

    it.each([
        ["logs out", setAuthUnauthenticated()],
        ["loses the session", sessionEnded({ notice: null })],
    ])("forgets what was loaded for the page when the user %s, so the next one never sees it", (_when, action) => {
        const store = makeStore(authenticated);
        store.dispatch(pageDataKept({ address: "/notes/7", key: "note:7", data: { title: "private" } }));
        store.dispatch(action);
        expect(store.getState().data).toMatchObject({ pageData: {}, pageDataOf: null });

        store.dispatch(pageMissing({ address: "/notes/8" }));
        store.dispatch(action);
        expect(store.getState().data.missingPage).toBeNull();
    });
});

const CHALLENGE = {
    token: "challenge-token",
    emailMasked: "d***@example.com",
    expiresAt: Date.now() + 5 * 60 * 1000,
    resendAvailableAt: Date.now() + 60 * 1000,
    resendsLeft: 3,
};

describe("loginThunk", () => {
    it("logs in, stores the account the login answered with and marks the session AUTHENTICATED", async () => {
        const login = vi.spyOn(authApi, "login").mockResolvedValue({ kind: "signedIn", user: TEST_USER });
        const fetchMe = vi.spyOn(authApi, "fetchMe");
        const store = createStore();

        const result = await store.dispatch(loginThunk({ email: "a@b.c", password: "pw" }));

        expect(login).toHaveBeenCalledWith({ email: "a@b.c", password: "pw" });
        expect(fetchMe).not.toHaveBeenCalled(); // the login response already carries the account
        expect(loginThunk.fulfilled.match(result)).toBe(true);
        expect(result.payload).toEqual({ kind: "signedIn", user: TEST_USER });
        expect(store.getState().data.auth).toEqual({ user: TEST_USER, status: AuthEnums.AUTHENTICATED });
    });

    it("clears the 'why you were logged out' notice once the user logs in again", async () => {
        vi.spyOn(authApi, "login").mockResolvedValue({ kind: "signedIn", user: TEST_USER });
        const store = makeStore({ authNotice: "Your account is no longer active." });

        await store.dispatch(loginThunk({ email: "a@b.c", password: "pw" }));

        expect(store.getState().data.authNotice).toBeNull();
    });

    it("a right password on a backend with the email code keeps the challenge and doesn't sign in yet", async () => {
        vi.spyOn(authApi, "login").mockResolvedValue({ kind: "challenge", challenge: CHALLENGE });
        const store = makeStore();

        const result = await store.dispatch(loginThunk({ email: "a@b.c", password: "pw" }));

        expect(loginThunk.fulfilled.match(result)).toBe(true);
        expect(store.getState().data.loginChallenge).toEqual(CHALLENGE);
        expect(store.getState().data.auth).toEqual({ user: null, status: AuthEnums.UNAUTHENTICATED });
    });

    it.each([
        ["a guest", { auth: { user: null, status: AuthEnums.UNAUTHENTICATED } }],
        ["a user who is still signed in here", authenticated],
        ["a visitor whose session nobody could check", checkFailed],
    ])("rejects with the API's message when login fails, and %s stays that", async (_case, state) => {
        vi.spyOn(authApi, "login").mockRejectedValue(new Error("The email or password is incorrect."));
        const store = makeStore(state);

        const result = await store.dispatch(loginThunk({ email: "x", password: "y" }));

        expect(loginThunk.rejected.match(result)).toBe(true);
        expect(result.payload).toBe("The email or password is incorrect.");
        expect(store.getState().data.auth).toEqual(state.auth);
    });

    it("a guest's old notice is gone after a failed login too", async () => {
        vi.spyOn(authApi, "login").mockRejectedValue(new Error("The email or password is incorrect."));
        const store = makeStore({ authNotice: "Your account is no longer active." });
        await store.dispatch(loginThunk({ email: "x", password: "y" }));
        expect(store.getState().data.authNotice).toBeNull();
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

    it("leaves the user signed in when the logout API fails: their cookies are still there", async () => {
        vi.spyOn(authApi, "logout").mockRejectedValue(new Error("network down"));
        const store = makeStore(authenticated);

        const result = await store.dispatch(logoutThunk());

        expect(logoutThunk.rejected.match(result)).toBe(true);
        expect(result.payload).toBe("network down");
        expect(store.getState().data.auth).toEqual({ user: TEST_USER, status: AuthEnums.AUTHENTICATED });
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

    it("an answer that comes after somebody else signed in meanwhile changes nothing", async () => {
        const other = { ...TEST_USER, id: "2", name: "Somebody Else" };
        const store = makeStore(checking);
        vi.spyOn(authApi, "fetchMe").mockImplementation(async () => {
            store.dispatch(setAuthUser({ user: other }));
            return TEST_USER;
        });

        await store.dispatch(checkSessionThunk());

        expect(store.getState().data.auth.user).toEqual(other);
    });

    it("says neither signed in nor signed out when the check gets no clear answer", async () => {
        vi.spyOn(authApi, "fetchMe").mockRejectedValue(new Error("Failed to load current user"));
        const store = makeStore(checking);

        const result = await store.dispatch(checkSessionThunk());

        expect(checkSessionThunk.rejected.match(result)).toBe(true);
        expect(result.payload).toBe("Failed to load current user");
        expect(store.getState().data.auth).toEqual({ user: null, status: AuthEnums.CHECK_FAILED });
    });

    it("a check that fails after the user signed in meanwhile changes nothing", async () => {
        const store = makeStore(checking);
        vi.spyOn(authApi, "fetchMe").mockImplementation(async () => {
            store.dispatch(setAuthUser({ user: TEST_USER }));
            throw new Error("network down");
        });

        await store.dispatch(checkSessionThunk());

        expect(store.getState().data.auth).toEqual({ user: TEST_USER, status: AuthEnums.AUTHENTICATED });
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

describe("login challenge state (AD-26)", () => {
    it("is kept by loginChallengeReceived and dropped by loginChallengeCleared", () => {
        const store = makeStore();
        store.dispatch(loginChallengeReceived({ challenge: CHALLENGE }));
        expect(store.getState().data.loginChallenge).toEqual(CHALLENGE);
        store.dispatch(loginChallengeCleared());
        expect(store.getState().data.loginChallenge).toBeNull();
    });

    it("a new pending login drops the old session's notice (it would come back on 'Use a different account')", () => {
        const store = makeStore({ authNotice: "Your account is no longer active." });
        store.dispatch(loginChallengeReceived({ challenge: CHALLENGE }));
        expect(store.getState().data.authNotice).toBeNull();
    });

    it("is dropped once the user is signed in", () => {
        const store = makeStore({ loginChallenge: CHALLENGE });
        store.dispatch(setAuthUser({ user: TEST_USER }));
        expect(store.getState().data.loginChallenge).toBeNull();
    });
});

describe("verifyLoginCodeThunk (login step 2, AD-26)", () => {
    it("sends the pending challenge's token with the code, signs the user in and drops the challenge", async () => {
        const verify = vi.spyOn(authApi, "verifyLoginCode").mockResolvedValue(TEST_USER);
        const store = makeStore({ loginChallenge: CHALLENGE, authNotice: "Your account is no longer active." });

        const result = await store.dispatch(verifyLoginCodeThunk({ code: "042917" }));

        expect(verify).toHaveBeenCalledWith("challenge-token", "042917");
        expect(verifyLoginCodeThunk.fulfilled.match(result)).toBe(true);
        expect(store.getState().data.auth).toEqual({ user: TEST_USER, status: AuthEnums.AUTHENTICATED });
        expect(store.getState().data.loginChallenge).toBeNull();
        expect(store.getState().data.authNotice).toBeNull();
    });

    it("a wrong code keeps the challenge for another try and rejects with the code and the backend's text", async () => {
        vi.spyOn(authApi, "verifyLoginCode").mockRejectedValue(backendError("That code is incorrect.", "wrong_code"));
        const store = makeStore({ loginChallenge: CHALLENGE });

        const result = await store.dispatch(verifyLoginCodeThunk({ code: "000000" }));

        expect(result.payload).toEqual({
            message: "That code is incorrect.",
            code: "wrong_code",
            retryAfterSeconds: undefined,
        });
        expect(store.getState().data.loginChallenge).toEqual(CHALLENGE);
        expect(store.getState().data.auth.status).toBe(AuthEnums.UNAUTHENTICATED);
    });

    it.each(["invalid_challenge", "account_inactive"])(
        "`%s` ends the pending login (back to the password step)",
        async (code) => {
            vi.spyOn(authApi, "verifyLoginCode").mockRejectedValue(backendError("gone", code));
            const store = makeStore({ loginChallenge: CHALLENGE });

            await store.dispatch(verifyLoginCodeThunk({ code: "123456" }));

            expect(store.getState().data.loginChallenge).toBeNull();
        }
    );

    it("a 429 keeps the challenge and passes Retry-After on", async () => {
        vi.spyOn(authApi, "verifyLoginCode").mockRejectedValue(
            backendError("Too many wrong codes.", "too_many_requests", 360)
        );
        const store = makeStore({ loginChallenge: CHALLENGE });

        const result = await store.dispatch(verifyLoginCodeThunk({ code: "123456" }));

        expect(result.payload).toMatchObject({ code: "too_many_requests", retryAfterSeconds: 360 });
        expect(store.getState().data.loginChallenge).toEqual(CHALLENGE);
    });

    it("without a pending login it calls nothing and says the sign-in has expired", async () => {
        const verify = vi.spyOn(authApi, "verifyLoginCode");
        const result = await makeStore().dispatch(verifyLoginCodeThunk({ code: "123456" }));
        expect(verify).not.toHaveBeenCalled();
        expect(result.payload).toEqual({ message: EXPIRED_SIGN_IN, code: "invalid_challenge" });
    });

    it("passes a network error's own text on, keeping the challenge", async () => {
        vi.spyOn(authApi, "verifyLoginCode").mockRejectedValue(new NetworkError());
        const store = makeStore({ loginChallenge: CHALLENGE });

        const result = await store.dispatch(verifyLoginCodeThunk({ code: "123456" }));

        expect(result.payload).toEqual({
            message: "Can't reach the server. Please check your connection and try again.",
        });
        expect(store.getState().data.loginChallenge).toEqual(CHALLENGE);
    });

    it("falls back to a fixed text when the failure is not an API error", async () => {
        vi.spyOn(authApi, "verifyLoginCode").mockRejectedValue("weird");
        const result = await makeStore({ loginChallenge: CHALLENGE }).dispatch(
            verifyLoginCodeThunk({ code: "123456" })
        );
        expect(result.payload).toEqual({ message: "Failed to verify the code" });
    });
});

describe("resendLoginCodeThunk (AD-26)", () => {
    it("replaces the challenge with the backend's updated one", async () => {
        const updated = { ...CHALLENGE, resendsLeft: 2, resendAvailableAt: CHALLENGE.resendAvailableAt + 60_000 };
        const resend = vi.spyOn(authApi, "resendLoginCode").mockResolvedValue(updated);
        const store = makeStore({ loginChallenge: CHALLENGE });

        await store.dispatch(resendLoginCodeThunk());

        expect(resend).toHaveBeenCalledWith("challenge-token");
        expect(store.getState().data.loginChallenge).toEqual(updated);
    });

    it("`resend_limit_reached` keeps the challenge (its code still works) but offers no more resends", async () => {
        vi.spyOn(authApi, "resendLoginCode").mockRejectedValue(backendError("No more codes.", "resend_limit_reached"));
        const store = makeStore({ loginChallenge: CHALLENGE });

        await store.dispatch(resendLoginCodeThunk());

        expect(store.getState().data.loginChallenge).toEqual({ ...CHALLENGE, resendsLeft: 0 });
    });

    it.each(["invalid_challenge", "account_inactive"])("`%s` ends the pending login", async (code) => {
        vi.spyOn(authApi, "resendLoginCode").mockRejectedValue(backendError("gone", code));
        const store = makeStore({ loginChallenge: CHALLENGE });
        await store.dispatch(resendLoginCodeThunk());
        expect(store.getState().data.loginChallenge).toBeNull();
    });

    it("a 429 leaves the challenge as it was and passes Retry-After on", async () => {
        vi.spyOn(authApi, "resendLoginCode").mockRejectedValue(backendError("Please wait.", "too_many_requests", 30));
        const store = makeStore({ loginChallenge: CHALLENGE });

        const result = await store.dispatch(resendLoginCodeThunk());

        expect(result.payload).toMatchObject({ retryAfterSeconds: 30 });
        expect(store.getState().data.loginChallenge).toEqual(CHALLENGE);
    });

    it("without a pending login it calls nothing and says the sign-in has expired", async () => {
        const resend = vi.spyOn(authApi, "resendLoginCode");
        const result = await makeStore().dispatch(resendLoginCodeThunk());
        expect(resend).not.toHaveBeenCalled();
        expect(result.payload).toEqual({ message: EXPIRED_SIGN_IN, code: "invalid_challenge" });
    });

    it("falls back to a fixed text when the failure is not an API error", async () => {
        vi.spyOn(authApi, "resendLoginCode").mockRejectedValue(undefined);
        const result = await makeStore({ loginChallenge: CHALLENGE }).dispatch(resendLoginCodeThunk());
        expect(result.payload).toEqual({ message: "Failed to send a new code" });
    });
});
