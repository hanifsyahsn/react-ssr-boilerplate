import { SERVICE_WORKER_PATH } from "../serviceWorker/pushWorker";
import { deletePushSubscription, fetchPushKey, savePushSubscription, type PushKeys } from "./pushApi";

// AD-41: this browser's push subscription. It exists only while a user who turned it on here is signed in.

/**
 * - `unavailable`: nothing to offer (the browser can't, the backend doesn't, or it couldn't be found out)
 * - `blocked`: the user blocked notifications for this site; only the browser's own settings undo that
 */
export type PushStatus = "unavailable" | "off" | "on" | "blocked";

/** The browser or its push service refused; its own error text is of no use to a user. */
export const PUSH_FAILED = "Push notifications couldn't be turned on in this browser. Please try again.";

export function isPushSupported(): boolean {
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

// ---- What the user chose, per user and per browser (a shared computer keeps each person's own choice) ----

export interface PushChoice {
    optedIn?: boolean;
    /** "Don't ask again", or turned off on purpose. */
    never?: boolean;
    /** The local day of the last "Not now". */
    notNowOn?: string;
}

export const choiceKey = (userId: string) => `app-web-push:${userId}`;

export function readChoice(userId: string): PushChoice {
    let stored: string | null;
    try {
        stored = window.localStorage.getItem(choiceKey(userId));
    } catch {
        return { never: true }; // storage blocked: a "no" couldn't be remembered, so never ask
    }
    try {
        const choice: unknown = JSON.parse(stored ?? "{}");
        return typeof choice === "object" && choice !== null ? choice : {};
    } catch {
        return {};
    }
}

export function writeChoice(userId: string, choice: PushChoice): void {
    try {
        window.localStorage.setItem(choiceKey(userId), JSON.stringify(choice));
    } catch {
        // Storage blocked or full: the choice lasts until the page is reloaded.
    }
}

/** Today in the user's own time zone, `YYYY-MM-DD`: "Not now" ends at their midnight. */
export function localDay(date = new Date()): string {
    const two = (n: number) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

// ---- The browser's subscription ----

function keyBytes(base64Url: string): Uint8Array<ArrayBuffer> {
    const raw = atob(base64Url.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
}

function madeWithKey(subscription: PushSubscription, key: Uint8Array): boolean {
    const used = subscription.options?.applicationServerKey;
    if (!used) return false;
    const bytes = new Uint8Array(used);
    return bytes.length === key.length && bytes.every((byte, i) => byte === key[i]);
}

/** Resolves once the worker runs. Not `serviceWorker.ready`: that never settles when the install fails. */
function activated(registration: ServiceWorkerRegistration): Promise<void> {
    if (registration.active) return Promise.resolve();
    const worker = registration.installing ?? registration.waiting;
    return new Promise((resolve, reject) => {
        if (!worker) return reject(new Error("no service worker"));
        worker.addEventListener("statechange", () => {
            if (worker.state === "activated") resolve();
            if (worker.state === "redundant") reject(new Error("the service worker failed to install"));
        });
    });
}

/** The browser's subscription for this server key: the one it has, or a new one when there is none or the key changed. */
async function subscribeBrowser(publicKey: string): Promise<PushKeys> {
    try {
        const key = keyBytes(publicKey);
        const registration = await navigator.serviceWorker.register(SERVICE_WORKER_PATH, {
            scope: "/",
            updateViaCache: "none",
        });
        await activated(registration);
        let subscription = await registration.pushManager.getSubscription();
        if (subscription && !madeWithKey(subscription, key)) {
            await subscription.unsubscribe();
            subscription = null;
        }
        subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        const { endpoint, keys } = subscription.toJSON();
        if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error("incomplete push subscription");
        return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
    } catch (err) {
        console.warn("[push] subscribing failed", err);
        throw new Error(PUSH_FAILED);
    }
}

/**
 * Ends this browser's subscription and takes its notifications off the screen. The push service then refuses the
 * old address, so nothing arrives any more even when the backend never heard of it (it drops the address on that
 * refusal).
 */
async function dropBrowserSubscription(): Promise<void> {
    savedId = null;
    const registration = await navigator.serviceWorker.getRegistration("/");
    if (!registration) return;
    for (const notification of await registration.getNotifications()) notification.close();
    await (await registration.pushManager.getSubscription())?.unsubscribe();
}

// ---- What the app calls. One job at a time, in the order asked: a sign-out right after "Enable" must win. ----

/** The backend's id of the saved subscription, to delete it with. */
let savedId: string | null = null;
let lastJob: Promise<unknown> = Promise.resolve();

function inTurn<T>(job: () => Promise<T>): Promise<T> {
    const result = lastJob.then(job);
    lastJob = result.catch(() => undefined);
    return result;
}

/**
 * False when the user it was for is no longer signed in. Subscribing can take half a minute: by then the request
 * would carry the next user's cookies and save the subscription as theirs, so it isn't sent.
 */
async function subscribeAndSave(publicKey: string, isCurrent: () => boolean): Promise<boolean> {
    const keys = await subscribeBrowser(publicKey);
    if (!isCurrent()) {
        await dropBrowserSubscription();
        return false;
    }
    savedId = await savePushSubscription(keys);
    return isCurrent();
}

/**
 * On every page load of a signed-in user. Who turned push on here gets the subscription checked and sent again (a
 * new session, a new server key or a subscription the browser replaced all heal here); for anyone else a
 * subscription left in the browser is somebody else's and goes, before the backend is asked: that call may fail.
 * `isCurrent`: whether this user is still the one signed in.
 */
export function startPush(
    userId: string,
    isCurrent: () => boolean
): Promise<{ status: PushStatus; publicKey: string | null }> {
    return inTurn(async () => {
        if (!isPushSupported() || !isCurrent()) return { status: "unavailable", publicKey: null };
        const choice = readChoice(userId);
        if (!choice.optedIn) await dropBrowserSubscription();
        const publicKey = await fetchPushKey();
        if (!publicKey) return { status: "unavailable", publicKey };
        if (Notification.permission === "denied") return { status: "blocked", publicKey };
        if (choice.optedIn && Notification.permission === "granted") {
            return { status: (await subscribeAndSave(publicKey, isCurrent)) ? "on" : "off", publicKey };
        }
        if (choice.optedIn) {
            // The permission was reset since: only a click may ask for it again.
            writeChoice(userId, { ...choice, optedIn: false });
            await dropBrowserSubscription();
        }
        return { status: "off", publicKey };
    });
}

/**
 * From a click only. The permission question comes first, before anything else is awaited: some browsers refuse it
 * once the click is over. `isCurrent`: whether this user is still the one signed in when the answer comes.
 */
export async function enablePush(userId: string, publicKey: string, isCurrent: () => boolean): Promise<PushStatus> {
    const permission = await Notification.requestPermission();
    if (permission === "denied") return "blocked";
    if (permission !== "granted") return "off"; // closed without an answer
    return inTurn(async () => {
        if (!isCurrent()) return "off";
        try {
            if (!(await subscribeAndSave(publicKey, isCurrent))) return "off";
        } catch (err) {
            await dropBrowserSubscription().catch(() => undefined);
            throw err;
        }
        writeChoice(userId, { optedIn: true });
        return "on";
    });
}

/** Turned off on purpose, so the card doesn't ask again either. */
export function disablePush(userId: string): Promise<PushStatus> {
    return inTurn<PushStatus>(async () => {
        writeChoice(userId, { never: true });
        // Best effort: without it the push service's refusal makes the backend drop the address.
        if (savedId) await deletePushSubscription(savedId).catch(() => undefined);
        await dropBrowserSubscription();
        return "off";
    });
}

/** Nobody is signed in here (logout, ended session, a guest's page load): no notification may arrive. */
export function dropPush(): Promise<void> {
    if (!isPushSupported()) return Promise.resolve();
    return inTurn(dropBrowserSubscription);
}
