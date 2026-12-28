import { safeNext } from "../service/loginNext";

// AD-41: what the service worker does, and all it does: show a push, open its page on a click. No `fetch` handler
// on purpose, so it never caches anything and AD-10's hashed bundles keep working as they do without it.

/** Served from the root (`src/server/app.tsx`), so its scope is the whole site. */
export const SERVICE_WORKER_PATH = "/sw.js";

/** Shown when a push carries no title of its own (browsers require a visible notification for every push). */
export const DEFAULT_TITLE = "You have a new notification";

// The part of ServiceWorkerGlobalScope used here: TypeScript's WebWorker lib can't be loaded next to DOM.
interface WindowClient {
    url: string;
    focus(): Promise<unknown>;
}
interface WaitableEvent {
    waitUntil(work: Promise<unknown>): void;
}
export interface PushEvent extends WaitableEvent {
    data: { json(): unknown } | null;
}
export interface NotificationClickEvent extends WaitableEvent {
    notification: { data?: unknown; close(): void };
}
export interface WorkerScope {
    location: { origin: string };
    registration: { showNotification(title: string, options: NotificationOptions): Promise<void> };
    clients: {
        matchAll(options: { type: "window"; includeUncontrolled: boolean }): Promise<readonly WindowClient[]>;
        openWindow(url: string): Promise<unknown>;
    };
    skipWaiting(): Promise<void>;
    addEventListener(type: "install", listener: (event: WaitableEvent) => void): void;
    addEventListener(type: "push", listener: (event: PushEvent) => void): void;
    addEventListener(type: "notificationclick", listener: (event: NotificationClickEvent) => void): void;
}

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : undefined);

/** The backend's payload `{ title, body, link, tag }`; anything missing or malformed falls back. */
function readPayload(data: PushEvent["data"]): Record<string, unknown> {
    try {
        const payload = data?.json();
        return typeof payload === "object" && payload !== null ? (payload as Record<string, unknown>) : {};
    } catch {
        return {};
    }
}

export function registerPushHandlers(scope: WorkerScope): void {
    // A new version takes over at once: with no `fetch` handler there are no pages it could break.
    scope.addEventListener("install", (event) => event.waitUntil(scope.skipWaiting()));

    // Shown even while a tab of the app has the focus: this app has no bell of its own to show it instead, and
    // browsers may take the permission away from a site that keeps a push to itself.
    scope.addEventListener("push", (event) => {
        const payload = readPayload(event.data);
        event.waitUntil(
            scope.registration.showNotification(text(payload.title) ?? DEFAULT_TITLE, {
                body: text(payload.body),
                // The same tag replaces the earlier notification instead of piling up.
                tag: text(payload.tag),
                data: { link: payload.link },
            })
        );
    });

    scope.addEventListener("notificationclick", (event) => {
        event.notification.close();
        const { link } = (event.notification.data ?? {}) as { link?: unknown };
        // AD-37: a link from outside only ever opens a page of this site.
        const url = `${scope.location.origin}${safeNext(link)}`;
        event.waitUntil(
            (async () => {
                const tabs = await scope.clients.matchAll({ type: "window", includeUncontrolled: true });
                const open = tabs.find((tab) => tab.url === url);
                // Never navigates a tab that shows another page: it may hold a half-filled form.
                if (open) await open.focus().catch(() => scope.clients.openWindow(url));
                else await scope.clients.openWindow(url);
            })()
        );
    });
}
