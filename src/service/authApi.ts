import api from "./api";
import { deserializeMany, deserializeOne, serialize, toApiError } from "./jsonApi";
import type {
    DeviceSession,
    DeviceSessionAttributes,
    LoginChallenge,
    LoginChallengeAttributes,
    User,
    UserAttributes,
} from "../types/auth";
import type { JsonApiDocument } from "../types/jsonApi";

export interface Credentials {
    email: string;
    password: string;
    /** "Remember this device": the session then has no 7-day cap. Sent only when true (the backend's default). */
    trustDevice?: boolean;
}

// Every call throws through `toApiError` (AD-16): a `JsonApiError` (`message` = the backend's `detail`, else
// `title`, else the per-call fallback; `code` to branch on; `retryAfterSeconds` of a 429), a `NetworkError`
// or a `TimeoutError`.

type UserResource = UserAttributes & { id: string; type: string };
type ChallengeResource = LoginChallengeAttributes & { id: string; type: string };

/** Only the fields the app keeps: the rest of the backend's account (`email_verified`, ...) stays out of the store. */
function toUser(document: JsonApiDocument<unknown>): User {
    const { id, email, name, role } = deserializeOne<UserResource>(document);
    return { id, email, name, role };
}

function toChallenge(challenge: ChallengeResource): LoginChallenge {
    return {
        token: challenge.challenge_token,
        emailMasked: challenge.email_masked,
        expiresAt: Date.parse(challenge.expires_at),
        resendAvailableAt: Date.parse(challenge.resend_available_at),
        resendsLeft: challenge.resends_left,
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
        const { email, password, trustDevice } = credentials;
        const attributes = trustDevice ? { email, password, trust_device: true } : { email, password };
        const res = await api.post<JsonApiDocument<unknown>>("/auth/login", serialize("sessions", attributes));
        if (res.status === 202) {
            const resource = deserializeOne<ChallengeResource | UserResource>(res.data);
            if (resource.type === "login-challenges") {
                return { kind: "challenge", challenge: toChallenge(resource as ChallengeResource) };
            }
        }
        return { kind: "signedIn", user: toUser(res.data) };
    } catch (err) {
        throw toApiError(err, "Failed to log in");
    }
}

/** Login step 2: the emailed code turns the challenge into a session (the backend sets the cookies). */
export async function verifyLoginCode(challengeToken: string, code: string): Promise<User> {
    try {
        const { data } = await api.post<JsonApiDocument<unknown>>(
            "/auth/login-otp-verifications",
            serialize("login-otp-verifications", { challenge_token: challengeToken, code })
        );
        return toUser(data);
    } catch (err) {
        throw toApiError(err, "Failed to verify the code");
    }
}

/** Sends a new code for a pending login (the earlier code stops working) and returns the updated challenge. */
export async function resendLoginCode(challengeToken: string): Promise<LoginChallenge> {
    try {
        const { data } = await api.post<JsonApiDocument<unknown>>(
            "/auth/login-otp-resends",
            serialize("login-otp-resends", { challenge_token: challengeToken })
        );
        return toChallenge(deserializeOne<ChallengeResource>(data));
    } catch (err) {
        throw toApiError(err, "Failed to send a new code");
    }
}

export interface Registration {
    name: string;
    email: string;
    password: string;
}

/**
 * Asks for an account (role `user`). Always a 202 with no account in it, the same for a new and a taken email (the
 * backend never tells which emails have one). A new email gets a verification link; the owner of a taken one gets
 * a "You already have an account" email. Not signed in (no cookies).
 */
export async function register(registration: Registration): Promise<void> {
    try {
        await api.post("/auth/register", serialize("users", registration));
    } catch (err) {
        throw toApiError(err, "Failed to create the account");
    }
}

/** Verifies the account's email with the token from the emailed link (24 h, works once). 204, no body. */
export async function verifyEmail(token: string): Promise<void> {
    try {
        await api.post("/auth/email-verifications", serialize("email-verifications", { token }));
    } catch (err) {
        throw toApiError(err, "Failed to verify the email");
    }
}

/** Shown after "Forgot password" when the answer carries no message of its own. */
export const RESET_LINK_SENT = "If an account exists for that email, we've sent a link to reset the password.";

/**
 * "Forgot password": asks the backend to email a reset link. Always a 202 with the same message, whether or not
 * the email has an account (the backend never tells), so the page shows that message as is.
 */
export async function requestPasswordReset(email: string): Promise<string> {
    try {
        const { data } = await api.post<{ meta?: { message?: unknown } }>(
            "/auth/password-reset-requests",
            serialize("password-reset-requests", { email })
        );
        const message = data?.meta?.message;
        return typeof message === "string" && message ? message : RESET_LINK_SENT;
    } catch (err) {
        throw toApiError(err, "Failed to send the reset link");
    }
}

/**
 * Sets a new password with the token from the emailed link (it works once). 204: every session of the account
 * has ended, this browser's too, and pending logins with it.
 */
export async function resetPassword(token: string, password: string): Promise<void> {
    try {
        await api.post("/auth/password-resets", serialize("password-resets", { token, password }));
    } catch (err) {
        throw toApiError(err, "Failed to set the new password");
    }
}

/**
 * Changes the signed-in user's password (the current one is required). 204: this device stays signed in, every other
 * one is signed out, pending logins end. Not in `AUTH_ENDPOINTS`: it is an authenticated call, so an expired access
 * token is refreshed and the change retried once like any other.
 */
export async function changePassword(currentPassword: string, password: string): Promise<void> {
    try {
        await api.post(
            "/auth/password-changes",
            serialize("password-changes", { current_password: currentPassword, password })
        );
    } catch (err) {
        throw toApiError(err, "Failed to change the password");
    }
}

type DeviceSessionResource = DeviceSessionAttributes & { id: string; type: string };

/** The caller's signed-in devices (`GET /api/me/sessions`, the backend's order: most recently used first). */
export async function listDeviceSessions(): Promise<DeviceSession[]> {
    try {
        const { data } = await api.get<JsonApiDocument<unknown>>("/me/sessions");
        return deserializeMany<DeviceSessionResource>(data).data.map((s) => ({
            id: s.id,
            userAgent: s.user_agent,
            clientIp: s.client_ip,
            trusted: s.trusted,
            createdAt: s.created_at,
            lastUsedAt: s.last_used_at,
            expiresAt: s.expires_at,
            current: s.current,
        }));
    } catch (err) {
        throw toApiError(err, "Failed to load your devices");
    }
}

/**
 * Signs one device out (`DELETE /api/me/sessions/{id}`, 204). Its next call is a 401 `session_ended`. A 404
 * `not_found` means it was already signed out or expired. Signing out the current session would be a logout:
 * the devices page doesn't offer it.
 */
export async function signOutDevice(id: string): Promise<void> {
    try {
        await api.delete(`/me/sessions/${encodeURIComponent(id)}`);
    } catch (err) {
        throw toApiError(err, "Failed to sign the device out");
    }
}

/** The caller's own account, read live (the role may be newer than at login). */
export async function fetchMe(): Promise<User> {
    try {
        const { data } = await api.get<JsonApiDocument<unknown>>("/me");
        return toUser(data);
    } catch (err) {
        throw toApiError(err, "Failed to load current user");
    }
}

export async function logout(): Promise<void> {
    try {
        await api.post("/auth/logout");
    } catch (err) {
        throw toApiError(err, "Failed to log out");
    }
}
