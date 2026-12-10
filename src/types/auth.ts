export type UserRole = "user" | "admin";

export interface User {
    id: string;
    email: string;
    name: string;
    /** Live role from `GET /api/me`; drive admin-only UI from this, not from the token. */
    role: UserRole;
}

export type UserAttributes = Omit<User, "id">;

/** `login-challenges` attributes (AD-26): the backend's answer to a right password, before the email code. */
export interface LoginChallengeAttributes {
    challenge_token: string;
    email_masked: string;
    expires_at: string;
    resend_available_at: string;
    resends_left: number;
}

/** A pending login waiting for its email code. Kept in memory only (the Redux store), never persisted. */
export interface LoginChallenge {
    /** Sent back with the code; dies with the challenge. Never put it in storage, a cookie or a URL. */
    token: string;
    /** Where the code went, e.g. "j***@example.com". */
    emailMasked: string;
    /** Epoch ms: the code stops working then, so the page goes back to the password step. */
    expiresAt: number;
    /** Epoch ms: no resend before this. */
    resendAvailableAt: number;
    resendsLeft: number;
}

/** `sessions` attributes of `GET /api/me/sessions`: one signed-in device (a live login). */
export interface DeviceSessionAttributes {
    user_agent: string;
    client_ip: string;
    trusted: boolean;
    created_at: string;
    last_used_at: string;
    /** When an untrusted session ends; `null` = trusted, no cap. */
    expires_at: string | null;
    /** The session of this request's own access token. */
    current: boolean;
}

/** One signed-in device as the devices page shows it. Dates stay RFC 3339 strings (formatted in the browser). */
export interface DeviceSession {
    /** The session id to sign it out with. */
    id: string;
    userAgent: string;
    clientIp: string;
    trusted: boolean;
    createdAt: string;
    lastUsedAt: string;
    expiresAt: string | null;
    current: boolean;
}
