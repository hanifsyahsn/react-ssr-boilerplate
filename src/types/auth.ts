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
