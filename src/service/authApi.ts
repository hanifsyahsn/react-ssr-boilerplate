import axios from "axios";
import api from "./api";
import { firstApiError } from "./session";
import type {
    JsonApiDataResponse,
    JsonApiResource,
    LoginChallenge,
    LoginChallengeAttributes,
    User,
    UserAttributes,
} from "../types/auth";

export interface Credentials {
    email: string;
    password: string;
}

/**
 * A failed auth call: `message` is the backend's `detail` (or `title`, or a per-call fallback), `code` its machine
 * reason to branch on (never branch on the text), `retryAfterSeconds` the `Retry-After` of a 429.
 */
export class AuthApiError extends Error {
    readonly code?: string;
    readonly retryAfterSeconds?: number;

    constructor(message: string, code?: string, retryAfterSeconds?: number) {
        super(message);
        this.name = "AuthApiError";
        this.code = code;
        this.retryAfterSeconds = retryAfterSeconds;
    }
}

function retryAfter(err: unknown): number | undefined {
    if (!axios.isAxiosError(err)) return undefined;
    const seconds = Number(err.response?.headers?.["retry-after"]);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

function toAuthError(err: unknown, fallback: string): AuthApiError {
    const apiError = firstApiError(err);
    return new AuthApiError(apiError ? apiError.detail || apiError.title : fallback, apiError?.code, retryAfter(err));
}

function toUser({ data }: JsonApiDataResponse<UserAttributes>): User {
    const { email, name, role } = data.attributes;
    return { id: data.id, email, name, role };
}

function toChallenge({ attributes }: JsonApiResource<LoginChallengeAttributes>): LoginChallenge {
    return {
        token: attributes.challenge_token,
        emailMasked: attributes.email_masked,
        expiresAt: Date.parse(attributes.expires_at),
        resendAvailableAt: Date.parse(attributes.resend_available_at),
        resendsLeft: attributes.resends_left,
    };
}

/** Login step 1 (AD-26): signed in at once (a backend without the email code), or a code is on its way. */
export type LoginResult = { kind: "signedIn"; user: User } | { kind: "challenge"; challenge: LoginChallenge };

/**
 * Logs in with email + password. A 202 `login-challenges` means the backend emailed a code (step 2:
 * `verifyLoginCode`); a 200 is the one-step login of a backend that hasn't adopted it (cookies set, account in `data`).
 * Branch on the answer, never on a backend version, so this FE works with both.
 */
export async function login(credentials: Credentials): Promise<LoginResult> {
    try {
        const res = await api.post<JsonApiDataResponse<UserAttributes | LoginChallengeAttributes>>("/auth/login", {
            data: { type: "sessions", attributes: credentials },
        });
        if (res.status === 202 && res.data.data.type === "login-challenges") {
            return {
                kind: "challenge",
                challenge: toChallenge(res.data.data as JsonApiResource<LoginChallengeAttributes>),
            };
        }
        return { kind: "signedIn", user: toUser(res.data as JsonApiDataResponse<UserAttributes>) };
    } catch (err) {
        throw toAuthError(err, "Failed to log in");
    }
}

/** Login step 2: the emailed code turns the challenge into a session (the backend sets the cookies). */
export async function verifyLoginCode(challengeToken: string, code: string): Promise<User> {
    try {
        const { data } = await api.post<JsonApiDataResponse<UserAttributes>>("/auth/login-otp-verifications", {
            data: { type: "login-otp-verifications", attributes: { challenge_token: challengeToken, code } },
        });
        return toUser(data);
    } catch (err) {
        throw toAuthError(err, "Failed to verify the code");
    }
}

/** Sends a new code for a pending login (the earlier code stops working) and returns the updated challenge. */
export async function resendLoginCode(challengeToken: string): Promise<LoginChallenge> {
    try {
        const { data } = await api.post<JsonApiDataResponse<LoginChallengeAttributes>>("/auth/login-otp-resends", {
            data: { type: "login-otp-resends", attributes: { challenge_token: challengeToken } },
        });
        return toChallenge(data.data);
    } catch (err) {
        throw toAuthError(err, "Failed to send a new code");
    }
}

/** The caller's own account, read live (the role may be newer than at login). */
export async function fetchMe(): Promise<User> {
    try {
        const { data } = await api.get<JsonApiDataResponse<UserAttributes>>("/me");
        return toUser(data);
    } catch (err) {
        throw toAuthError(err, "Failed to load current user");
    }
}

export async function logout(): Promise<void> {
    try {
        await api.post("/auth/logout");
    } catch (err) {
        throw toAuthError(err, "Failed to log out");
    }
}
