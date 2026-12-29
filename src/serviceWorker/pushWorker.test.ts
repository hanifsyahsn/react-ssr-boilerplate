import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_TITLE, registerPushHandlers, type WorkerScope } from "./pushWorker";
import { OFF_SITE_PATHS } from "../test/offSitePaths";

const ORIGIN = "https://app.example.com";

/** A service worker scope with these tabs open; `fire` runs an event to the end of its `waitUntil` work. */
function startWorker(tabUrls: string[] = [], { focusFails = false } = {}) {
    const listeners = new Map<string, (event: any) => void>();
    const tabs = tabUrls.map((url) => ({
        url,
        navigate: vi.fn(),
        focus: vi.fn(async () => {
            if (focusFails) throw new Error("not allowed");
        }),
    }));
    const scope = {
        location: { origin: ORIGIN },
        registration: { showNotification: vi.fn(async (_title: string, _options: any) => undefined) },
        clients: { matchAll: vi.fn(async () => tabs), openWindow: vi.fn(async () => undefined) },
        skipWaiting: vi.fn(async () => undefined),
        addEventListener: (type: string, listener: (event: any) => void) => listeners.set(type, listener),
    };
    registerPushHandlers(scope as unknown as WorkerScope);
    const fire = async (type: string, event: object = {}) => {
        const work: Promise<unknown>[] = [];
        listeners.get(type)!({ ...event, waitUntil: (p: Promise<unknown>) => work.push(p) });
        expect(work.length).toBeGreaterThan(0); // else the browser may stop the worker midway
        await Promise.all(work);
    };
    const click = async (link?: unknown) => {
        const close = vi.fn();
        await fire("notificationclick", { notification: { close, data: link === undefined ? undefined : { link } } });
        return close;
    };
    return { scope, tabs, listeners, fire, click };
}

const push = (payload: unknown) => ({ data: { json: () => payload } });

describe("service worker: showing a push", () => {
    it("shows the backend's title and body, replacing an earlier one with the same tag", async () => {
        const { scope, fire } = startWorker();
        await fire(
            "push",
            push({ title: "Approved", body: "Your request was approved.", link: "/a?b=1", tag: "digest" })
        );
        expect(scope.registration.showNotification).toHaveBeenCalledExactlyOnceWith("Approved", {
            body: "Your request was approved.",
            tag: "digest",
            data: { link: "/a?b=1" },
        });
    });

    it("shows it also while a tab of the app is open", async () => {
        const { scope, fire } = startWorker([`${ORIGIN}/`]);
        await fire("push", push({ title: "Approved" }));
        expect(scope.registration.showNotification).toHaveBeenCalledOnce();
    });

    it.each([
        ["no data", { data: null }],
        ["data that isn't JSON", { data: { json: () => JSON.parse("plain text") } }],
        ["JSON that isn't an object", push("hello")],
        ["null", push(null)],
        ["a blank title and fields of the wrong type", push({ title: " ", body: 5, tag: {} })],
    ])("still shows a notification for a push with %s", async (_name, event) => {
        const { scope, fire } = startWorker();
        await fire("push", event);
        const [title, options] = scope.registration.showNotification.mock.calls[0]!;
        expect(title).toBe(DEFAULT_TITLE);
        expect(options).toMatchObject({ body: undefined, tag: undefined });
    });
});

describe("service worker: clicking a notification", () => {
    it("closes it and opens the linked page in a new tab, leaving a tab on another page alone", async () => {
        const { scope, tabs, click } = startWorker([`${ORIGIN}/form`]);
        const close = await click("/requests/7?tab=notes#last");
        expect(close).toHaveBeenCalledOnce();
        expect(scope.clients.openWindow).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/requests/7?tab=notes#last`);
        expect(tabs[0]!.focus).not.toHaveBeenCalled();
        expect(tabs[0]!.navigate).not.toHaveBeenCalled();
    });

    it("goes to the tab that already shows the page instead of opening another", async () => {
        const { scope, tabs, click } = startWorker([`${ORIGIN}/`, `${ORIGIN}/requests/7`]);
        await click("/requests/7");
        expect(tabs[1]!.focus).toHaveBeenCalledOnce();
        expect(scope.clients.openWindow).not.toHaveBeenCalled();
    });

    it("sees tabs opened before the worker existed", async () => {
        const { scope, click } = startWorker();
        await click("/");
        expect(scope.clients.matchAll).toHaveBeenCalledWith({ type: "window", includeUncontrolled: true });
    });

    it("opens a new tab when the browser won't focus the existing one", async () => {
        const { scope, click } = startWorker([`${ORIGIN}/a`], { focusFails: true });
        await click("/a");
        expect(scope.clients.openWindow).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/a`);
    });

    it.each([...OFF_SITE_PATHS, "https://evil.example/", "javascript:alert(1)", "/api/me", 5, null, undefined])(
        "opens the home page for the link %j, never another site (AD-37)",
        async (link) => {
            const { scope, click } = startWorker();
            await click(link);
            expect(scope.clients.openWindow).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/`);
        }
    );
});

describe("service worker: life cycle", () => {
    it("a new version takes over without waiting for every tab to close", async () => {
        const { scope, fire } = startWorker();
        await fire("install");
        expect(scope.skipWaiting).toHaveBeenCalledOnce();
    });

    it("never touches the app's requests, so nothing is served from a cache of its own (AD-10)", () => {
        expect([...startWorker().listeners.keys()].sort()).toEqual(["install", "notificationclick", "push"]);
    });
});

describe("service worker entry", () => {
    afterEach(() => vi.restoreAllMocks());

    it("listens on the worker's own scope", async () => {
        const listen = vi.spyOn(self, "addEventListener").mockImplementation(() => undefined);
        await import("./sw");
        expect(listen.mock.calls.map(([type]) => type)).toEqual(["install", "push", "notificationclick"]);
    });
});
