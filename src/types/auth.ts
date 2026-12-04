export type UserRole = "user" | "admin";

export interface User {
    id: string;
    email: string;
    name: string;
    /** Live role from `GET /api/me`; drive admin-only UI from this, not from the token. */
    role: UserRole;
}

export type UserAttributes = Omit<User, "id">;

export interface JsonApiResource<TAttributes> {
    type: string;
    id: string;
    attributes: TAttributes;
}

export interface JsonApiDataResponse<TAttributes> {
    data: JsonApiResource<TAttributes>;
}

export interface JsonApiErrorObject {
    status: string;
    /** Machine-readable reason. Branch on this, never on `detail` (the text may change). */
    code?: string;
    title: string;
    detail?: string;
    source?: { pointer?: string; parameter?: string; header?: string };
}

export interface JsonApiErrorResponse {
    errors: JsonApiErrorObject[];
}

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
