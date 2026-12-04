import { configureStore, createSlice, createAsyncThunk, type PayloadAction } from "@reduxjs/toolkit";
import { AuthEnums } from "../enums/auth";
import * as authApi from "../service/authApi";
import type { Credentials, LoginResult } from "../service/authApi";
import { AuthApiError } from "../service/authApi";
import { ACCOUNT_INACTIVE, INVALID_CHALLENGE, RESEND_LIMIT_REACHED } from "../service/session";
import type { LoginChallenge, User } from "../types/auth";

interface AuthState {
    user: User | null;
    status: (typeof AuthEnums)[keyof typeof AuthEnums];
}

export interface DataState {
    items: unknown[];
    about: Record<string, unknown>;
    auth: AuthState;
    /** Why the session ended, shown on the login page (e.g. "Your account is no longer active."). */
    authNotice: string | null;
    /**
     * A login waiting for its email code (AD-26). Client memory only: the server never has one, so it is always
     * null in `__PRELOADED_STATE__`, and a reload drops it (the user logs in again).
     */
    loginChallenge: LoginChallenge | null;
    error: string | null;
}

/** Why an auth step failed: the text to show, the backend's `code` and a 429's `Retry-After` in seconds. */
export interface AuthFailure {
    message: string;
    code?: string;
    retryAfterSeconds?: number;
}

const initialState: DataState = {
    items: [],
    about: {},
    auth: {
        user: null,
        status: AuthEnums.CHECKING,
    },
    authNotice: null,
    loginChallenge: null,
    error: null,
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
        /** Logged out for an ordinary reason (logout, failed login, failed check): no old notice survives. */
        setAuthUnauthenticated: (state) => {
            state.auth.user = null;
            state.auth.status = AuthEnums.UNAUTHENTICATED;
            state.authNotice = null;
        },
        /** The backend ended the session (expired, signed out elsewhere, account deactivated). */
        sessionEnded: (state, action: PayloadAction<{ notice: string | null }>) => {
            state.auth.user = null;
            state.auth.status = AuthEnums.UNAUTHENTICATED;
            state.authNotice = action.payload.notice;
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
        fetchAbout: (state, action: PayloadAction<{ about: Record<string, unknown> }>) => {
            state.about = action.payload.about;
        },
        fetchError: (state, action: PayloadAction<{ error: string }>) => {
            state.error = action.payload.error;
        },
    },
});

export const {
    fetchAbout,
    fetchError,
    loginChallengeCleared,
    loginChallengeReceived,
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
    if (err instanceof AuthApiError) {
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
    async (credentials, { dispatch, rejectWithValue }) => {
        try {
            const result = await authApi.login(credentials);
            if (result.kind === "signedIn") {
                dispatch(setAuthUser({ user: result.user }));
            } else {
                dispatch(loginChallengeReceived({ challenge: result.challenge }));
            }
            return result;
        } catch (err) {
            dispatch(setAuthUnauthenticated());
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

// biome-ignore lint/suspicious/noConfusingVoidType: `void` arg is how RTK types a thunk called with no argument
export const logoutThunk = createAsyncThunk("auth/logout", async (_: void, { dispatch }) => {
    await authApi.logout().catch(() => undefined);
    dispatch(setAuthUnauthenticated());
});

// The server rendered CHECKING (session cookie present, access token expired):
// `me` through the API client refreshes once on its 401 and retries. A failed
// check leaves the user logged out, unless the API client already ended the
// session itself (that also sets the notice).
export const checkSessionThunk = createAsyncThunk<User, void, { rejectValue: string }>(
    "auth/check",
    async (_arg, { dispatch, getState, rejectWithValue }) => {
        try {
            const user = await authApi.fetchMe();
            dispatch(setAuthUser({ user }));
            return user;
        } catch (err) {
            const { data } = getState() as { data: DataState };
            if (data.auth.status === AuthEnums.CHECKING) {
                dispatch(setAuthUnauthenticated());
            }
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
