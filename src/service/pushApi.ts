import api from "./api";
import { JsonApiError, deserializeOne, serialize, toApiError } from "./jsonApi";
import type { JsonApiDocument } from "../types/jsonApi";

// The backend's web push endpoints (AD-41). They are authenticated calls: an expired access token is refreshed and
// the call retried (not in `AUTH_ENDPOINTS`).

/** A hanging call must not hold up the sign-out clean-up that waits behind it (webPush.ts runs one job at a time). */
const TIMEOUT_MS = 15_000;

export interface PushKeys {
    endpoint: string;
    p256dh: string;
    auth: string;
}

/** The server's public (VAPID) key, or null when it doesn't send web push: switched off, or a backend without it. */
export async function fetchPushKey(): Promise<string | null> {
    try {
        const { data } = await api.get<JsonApiDocument<unknown>>("/app-config", { timeout: TIMEOUT_MS });
        return (
            deserializeOne<{ id: string; type: string; web_push_public_key?: string | null }>(data)
                .web_push_public_key || null
        );
    } catch (err) {
        const error = toApiError(err, "Failed to load the app's settings");
        if (error instanceof JsonApiError && error.status === 404) return null;
        throw error;
    }
}

/** Ties this browser's subscription to the current session (again, if it already was). Returns its id. */
export async function savePushSubscription(keys: PushKeys): Promise<string> {
    try {
        const { data } = await api.post<JsonApiDocument<unknown>>(
            "/me/push-subscriptions",
            serialize("push-subscriptions", { ...keys }),
            { timeout: TIMEOUT_MS }
        );
        return deserializeOne<{ id: string; type: string }>(data).id;
    } catch (err) {
        throw toApiError(err, "Failed to turn on push notifications");
    }
}

export async function deletePushSubscription(id: string): Promise<void> {
    try {
        await api.delete(`/me/push-subscriptions/${encodeURIComponent(id)}`, { timeout: TIMEOUT_MS });
    } catch (err) {
        throw toApiError(err, "Failed to turn off push notifications");
    }
}
