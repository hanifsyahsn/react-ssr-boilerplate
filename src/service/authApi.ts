import api from "./api";
import { firstApiError } from "./session";
import type { JsonApiDataResponse, User, UserAttributes } from "../types/auth";

export interface Credentials {
    email: string;
    password: string;
}

function toErrorMessage(err: unknown, fallback: string): string {
    const apiError = firstApiError(err);
    return apiError ? apiError.detail || apiError.title : fallback;
}

function toUser({ data }: JsonApiDataResponse<UserAttributes>): User {
    const { email, name, role } = data.attributes;
    return { id: data.id, email, name, role };
}

/** Logs in (the backend sets the session cookies) and returns the account. */
export async function login(credentials: Credentials): Promise<User> {
    try {
        const { data } = await api.post<JsonApiDataResponse<UserAttributes>>("/auth/login", {
            data: { type: "sessions", attributes: credentials },
        });
        return toUser(data);
    } catch (err) {
        throw new Error(toErrorMessage(err, "Failed to log in"));
    }
}

/** The caller's own account, read live (the role may be newer than at login). */
export async function fetchMe(): Promise<User> {
    try {
        const { data } = await api.get<JsonApiDataResponse<UserAttributes>>("/me");
        return toUser(data);
    } catch (err) {
        throw new Error(toErrorMessage(err, "Failed to load current user"));
    }
}

export async function logout(): Promise<void> {
    try {
        await api.post("/auth/logout");
    } catch (err) {
        throw new Error(toErrorMessage(err, "Failed to log out"));
    }
}
