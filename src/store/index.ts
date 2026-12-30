import { configureStore, createSlice, createAsyncThunk, type PayloadAction } from "@reduxjs/toolkit";
import { AuthEnums } from "../enums/auth";
import * as authApi from "../service/authApi";
import type { Credentials, LoginResult } from "../service/authApi";
import { JsonApiError } from "../service/jsonApi";
import { ACCOUNT_INACTIVE, INVALID_CHALLENGE, RESEND_LIMIT_REACHED } from "../service/session";
import type { LoginChallenge, User } from "../types/auth";

interface AuthState {
    user: User | null;
    status: (typeof AuthEnums)[keyof typeof AuthEnums];
}

export interface DataState {
    /** Answers the server loaded for the page (`fetchData`), until the page takes them over (`usePageData`). */
    pageData: Record<string, unknown>;
    /** Whose answers `pageData` holds (`pageAddress`): another page with the same key must not take them. */
    pageDataOf: string | null;
    /** The page whose record doesn't exist (`pageAddress`): the app shows "Page not found" there. */
    missingPage: string | null;
    auth: AuthState;
    /** Why the session ended, shown on the login page (e.g. "Your account is no longer active."). */
    authNotice: string | null;
    /**
     * A login waiting for its email code (AD-26). Client memory only: the server never has one, so it is always
     * null in `__PRELOADED_STATE__`, and a reload drops it (the user logs in again).
     */
    loginChallenge: LoginChallenge | null;
}

/** Why an auth step failed: the text to show, the backend's `code` and a 429's `Retry-After` in seconds. */
export interface AuthFailure {
    message: string;
    code?: string;
    retryAfterSeconds?: number;
}

const initialState: DataState = {
    pageData: {},
    pageDataOf: null,
    missingPage: null,
    auth: {
        user: null,
        status: AuthEnums.CHECKING,
    },
    authNotice: null,
    loginChallenge: null,
};

/** What was loaded for one page and one user: gone when either is. */
const forgetPage = (state: DataState) => {
    state.pageData = {};
    state.pageDataOf = null;
    state.missingPage = null;
};

const dataSlice = createSlice({
    name: "data",
    initialState,
    reducers: {
        setAuthChecking: (state) => {
            state.auth.status = AuthEnums.CHECKING;
        },
        setAuthUser: (state, action: PayloadAction<{ user: User }>) => {
            state.auth.user = action.payload.user;
            state.auth.status = AuthEnums.AUTHENTICATED;
            state.authNotice = null;
            state.loginChallenge = null;
        },
        /** Nobody could say whether the session is alive: the page offers another try, not the login page. */
        sessionCheckFailed: (state) => {
            state.auth.status = AuthEnums.CHECK_FAILED;
        },
        /** Logged out for an ordinary reason (logout, failed login): no old notice survives. */
        setAuthUnauthenticated: (state) => {
            state.auth.user = null;
            state.auth.status = AuthEnums.UNAUTHENTICATED;
            state.authNotice = null;
            forgetPage(state);
        },
        /** The backend ended the session (expired, signed out elsewhere, account deactivated). */
        sessionEnded: (state, action: PayloadAction<{ notice: string | null }>) => {
            state.auth.user = null;
            state.auth.status = AuthEnums.UNAUTHENTICATED;
            state.authNotice = action.payload.notice;
            forgetPage(state);
        },
        /** The backend emailed a code (login step 1, or a resend): show the code step with these details. */
        loginChallengeReceived: (state, action: PayloadAction<{ challenge: LoginChallenge }>) => {
            state.loginChallenge = action.payload.challenge;
            state.authNotice = null; // the old session's notice is over once a new login is under way
        },
        /** The pending login is over (expired, dead, the user went back): back to the password step. */
        loginChallengeCleared: (state) => {
            state.loginChallenge = null;
        },
        pageDataKept: (state, action: PayloadAction<{ address: string; key: string; data: unknown }>) => {
            state.pageDataOf = action.payload.address;
            state.pageData[action.payload.key] = action.payload.data;
        },
        /** The page holds the answer itself now: coming back to it later asks again. */
        pageDataTaken: (state, action: PayloadAction<{ key: string }>) => {
            delete state.pageData[action.payload.key];
        },
        pageMissing: (state, action: PayloadAction<{ address: string }>) => {
            forgetPage(state); // nobody will take what was loaded for it
            state.missingPage = action.payload.address;
        },
        /** The visitor went to another page. */
        pageLeft: forgetPage,
    },
});

export const {
    loginChallengeCleared,
    loginChallengeReceived,
    pageDataKept,
    pageDataTaken,
    pageLeft,
    pageMissing,
    sessionCheckFailed,
    sessionEnded,
    setAuthChecking,
    setAuthUser,
    setAuthUnauthenticated,
} = dataSlice.actions;

/** Shown when a pending login ran out (the backend's own words for `invalid_challenge`). */
export const EXPIRED_SIGN_IN = "This sign-in has expired. Please sign in again.";

function errorMessage(err: unknown, fallback: string): string {
    return err instanceof Error ? err.message : fallback;
}

function authFailure(err: unknown, fallback: string): AuthFailure {
    if (err instanceof JsonApiError) {
        return { message: err.message, code: err.code, retryAfterSeconds: err.retryAfterSeconds };
    }
    return { message: errorMessage(err, fallback) };
}

/** Codes after which the pending login can't go on: the user starts again from the password step. */
const CHALLENGE_OVER_CODES: ReadonlySet<string | undefined> = new Set([INVALID_CHALLENGE, ACCOUNT_INACTIVE]);

// Login step 1. A one-step backend sets the cookies and answers with the account (no separate `me` call);
// a backend with the email code (AD-26) answers with a challenge, kept for the code step.
export const loginThunk = createAsyncThunk<LoginResult, Credentials, { rejectValue: string }>(
    "auth/login",
    async (credentials, { dispatch, getState, rejectWithValue }) => {
        try {
            const result = await authApi.login(credentials);
            if (result.kind === "signedIn") {
                dispatch(setAuthUser({ user: result.user }));
            } else {
                dispatch(loginChallengeReceived({ challenge: result.challenge }));
            }
            return result;
        } catch (err) {
            // Clears a guest's old notice. A session that is still there (this page is open to signed-in users too), or
            // that nobody could check, isn't over because of a wrong password.
            const { data } = getState() as { data: DataState };
            if (data.auth.status === AuthEnums.UNAUTHENTICATED) dispatch(setAuthUnauthenticated());
            return rejectWithValue(errorMessage(err, "Login failed"));
        }
    }
);

// Login step 2 (AD-26): the code from the email. Right → signed in (the challenge is dropped with it).
// `wrong_code` keeps the challenge for another try; `invalid_challenge` / `account_inactive` end it.
export const verifyLoginCodeThunk = createAsyncThunk<User, { code: string }, { rejectValue: AuthFailure }>(
    "auth/verifyLoginCode",
    async ({ code }, { dispatch, getState, rejectWithValue }) => {
        const challenge = (getState() as { data: DataState }).data.loginChallenge;
        if (!challenge) {
            return rejectWithValue({ message: EXPIRED_SIGN_IN, code: INVALID_CHALLENGE });
        }
        try {
            const user = await authApi.verifyLoginCode(challenge.token, code);
            dispatch(setAuthUser({ user }));
            return user;
        } catch (err) {
            const failure = authFailure(err, "Failed to verify the code");
            if (CHALLENGE_OVER_CODES.has(failure.code)) {
                dispatch(loginChallengeCleared());
            }
            return rejectWithValue(failure);
        }
    }
);

// A new code for the pending login. `resend_limit_reached` keeps the challenge (the last code still works) but
// offers no more resends; `invalid_challenge` / `account_inactive` end it.
export const resendLoginCodeThunk = createAsyncThunk<LoginChallenge, void, { rejectValue: AuthFailure }>(
    "auth/resendLoginCode",
    async (_arg, { dispatch, getState, rejectWithValue }) => {
        const challenge = (getState() as { data: DataState }).data.loginChallenge;
        if (!challenge) {
            return rejectWithValue({ message: EXPIRED_SIGN_IN, code: INVALID_CHALLENGE });
        }
        try {
            const updated = await authApi.resendLoginCode(challenge.token);
            dispatch(loginChallengeReceived({ challenge: updated }));
            return updated;
        } catch (err) {
            const failure = authFailure(err, "Failed to send a new code");
            if (CHALLENGE_OVER_CODES.has(failure.code)) {
                dispatch(loginChallengeCleared());
            } else if (failure.code === RESEND_LIMIT_REACHED) {
                dispatch(loginChallengeReceived({ challenge: { ...challenge, resendsLeft: 0 } }));
            }
            return rejectWithValue(failure);
        }
    }
);

// The backend answers 204 also for a session that is long over, so any failure means: still signed in. The cookies are
// HttpOnly, only an answer of the server removes them.
export const logoutThunk = createAsyncThunk<void, void, { rejectValue: string }>(
    "auth/logout",
    async (_arg, { dispatch, rejectWithValue }) => {
        try {
            await authApi.logout();
        } catch (err) {
            return rejectWithValue(errorMessage(err, "Failed to log out"));
        }
        dispatch(setAuthUnauthenticated());
    }
);

// The server rendered CHECKING (session cookie present, access token expired):
// `me` through the API client refreshes once on its 401 and retries. Only a
// session-end code logs the user out, and the API client does that itself
// (with the notice). After any other failure the session may still be fine.
export const checkSessionThunk = createAsyncThunk<User, void, { rejectValue: string }>(
    "auth/check",
    async (_arg, { dispatch, getState, rejectWithValue }) => {
        const isOpen = () => {
            const { status } = (getState() as { data: DataState }).data.auth;
            return status === AuthEnums.CHECKING || status === AuthEnums.CHECK_FAILED;
        };
        try {
            const user = await authApi.fetchMe();
            if (isOpen()) dispatch(setAuthUser({ user })); // else somebody signed in or out while it ran: that counts
            return user;
        } catch (err) {
            if (isOpen()) dispatch(sessionCheckFailed());
            return rejectWithValue(errorMessage(err, "Session check failed"));
        }
    }
);

export type PreloadedRootState = { data: DataState };

export const createStore = (preloadedState?: PreloadedRootState) =>
    configureStore({
        reducer: {
            data: dataSlice.reducer,
        },
        preloadedState,
    });

export type AppStore = ReturnType<typeof createStore>;
export type RootState = ReturnType<AppStore["getState"]>;
export type AppDispatch = AppStore["dispatch"];
