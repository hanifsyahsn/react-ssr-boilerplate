import { configureStore, createSlice, createAsyncThunk, type PayloadAction } from "@reduxjs/toolkit";
import { AuthEnums } from "../enums/auth";
import * as authApi from "../service/authApi";
import type { Credentials } from "../service/authApi";
import type { User } from "../types/auth";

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
    error: string | null;
}

const initialState: DataState = {
    items: [],
    about: {},
    auth: {
        user: null,
        status: AuthEnums.CHECKING,
    },
    authNotice: null,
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
    sessionEnded,
    setAuthChecking,
    setAuthUser,
    setAuthUnauthenticated,
} = dataSlice.actions;

function errorMessage(err: unknown, fallback: string): string {
    return err instanceof Error ? err.message : fallback;
}

// The backend sets the session cookies and answers with the account, so no
// separate `me` call is needed right after logging in.
export const loginThunk = createAsyncThunk<User, Credentials, { rejectValue: string }>(
    "auth/login",
    async (credentials, { dispatch, rejectWithValue }) => {
        try {
            const user = await authApi.login(credentials);
            dispatch(setAuthUser({ user }));
            return user;
        } catch (err) {
            dispatch(setAuthUnauthenticated());
            return rejectWithValue(errorMessage(err, "Login failed"));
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
