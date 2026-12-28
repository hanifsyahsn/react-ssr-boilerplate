import { vi } from "vitest";

// A browser with web push for jsdom, which has none: one service worker registration, its subscription and its
// notifications, plus the permission question.

const bytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

export interface FakePushOptions {
    permission?: NotificationPermission;
    /** What the user answers when asked. */
    answer?: NotificationPermission;
    /** The service worker fails to install. */
    installFails?: boolean;
}

export function fakePush({ permission = "default", answer = "granted", installFails = false }: FakePushOptions = {}) {
    let made = 0;
    const state = {
        permission,
        /** The live subscription, as the browser holds it. */
        subscription: null as null | { endpoint: string; key: Uint8Array },
        registered: false,
        /** Titles of the notifications on the screen. */
        shown: [] as string[],
    };
    const subscriptionObject = () => {
        const current = state.subscription;
        if (!current) return null;
        return {
            endpoint: current.endpoint,
            options: { applicationServerKey: current.key.buffer },
            toJSON: () => ({ endpoint: current.endpoint, keys: { p256dh: "p256dh-key", auth: "auth-secret" } }),
            unsubscribe: async () => {
                if (state.subscription === current) state.subscription = null;
                return true;
            },
        };
    };
    const subscribe = vi.fn(async ({ applicationServerKey }: { applicationServerKey: Uint8Array }) => {
        made += 1;
        state.subscription = { endpoint: `https://push.example.com/${made}`, key: applicationServerKey };
        return subscriptionObject();
    });
    const worker = Object.assign(new EventTarget(), { state: "installing" });
    const registration = {
        active: null as unknown,
        installing: worker,
        waiting: null,
        pushManager: { getSubscription: async () => subscriptionObject(), subscribe },
        getNotifications: async () =>
            state.shown.map((title) => ({
                close: () => {
                    state.shown = state.shown.filter((t) => t !== title);
                },
            })),
    };
    const register = vi.fn(async () => {
        state.registered = true;
        if (!registration.active) {
            setTimeout(() => {
                worker.state = installFails ? "redundant" : "activated";
                if (!installFails) registration.active = worker;
                worker.dispatchEvent(new Event("statechange"));
            });
        }
        return registration;
    });
    const requestPermission = vi.fn(async () => {
        state.permission = answer;
        return answer;
    });

    vi.stubGlobal("PushManager", class {});
    vi.stubGlobal("Notification", {
        get permission() {
            return state.permission;
        },
        requestPermission,
    });
    Object.defineProperty(navigator, "serviceWorker", {
        configurable: true,
        value: { register, getRegistration: async () => (state.registered ? registration : undefined) },
    });

    return {
        state,
        subscribe,
        register,
        requestPermission,
        /** A subscription already in the browser from an earlier visit. */
        alreadySubscribed(publicKey: string, endpoint = "https://push.example.com/earlier") {
            state.registered = true;
            registration.active = worker;
            state.subscription = { endpoint, key: bytes(publicKey) };
        },
    };
}

/** An empty `localStorage`: newer Node versions put an unusable one of their own in front of jsdom's. */
export function fakeStorage(): Storage {
    const items = new Map<string, string>();
    const storage: Storage = {
        get length() {
            return items.size;
        },
        key: (i) => [...items.keys()][i] ?? null,
        getItem: (key) => items.get(key) ?? null,
        setItem: (key, value) => void items.set(key, value),
        removeItem: (key) => void items.delete(key),
        clear: () => items.clear(),
    };
    vi.stubGlobal("localStorage", storage);
    return storage;
}

/** jsdom has no `navigator.serviceWorker`: call in `afterEach` (the globals are unstubbed by the config). */
export function removeFakePush() {
    Reflect.deleteProperty(navigator, "serviceWorker");
}
