import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import App from "../../pages/App";
import { PUSH_BLOCKED } from "./PushSetting";
import { PUSH_FAILED, choiceKey, localDay } from "../../service/webPush";
import { sessionEnded, setAuthUnauthenticated, setAuthUser } from "../../store";
import { setStore } from "../../store/storeRef";
import { loadAllPages } from "../../test/pages";
import { fakePush, fakeStorage, removeFakePush, type FakePushOptions } from "../../test/fakePush";
import {
    API,
    apiError,
    appConfigResponse,
    pushSubscriptionResponse,
    server,
    setupMswServer,
} from "../../test/mswServer";
import { TEST_USER, authenticated, checkFailed, checking, makeStore, renderWithProviders } from "../../test/render";
import { MOCK_PUSH_PUBLIC_KEY as KEY } from "../../server/mockAuth";
import type { DataState } from "../../store";

// Integration: App (card, devices page) -> provider -> webPush.ts -> a fake browser and a fake backend.
setupMswServer();

const OTHER_KEY = "BHgQ1Yh0c3Sg4m5cJb1F0y0n2mV8g0Zr9l6eW3n1k2o4Xq7uT8vB5aC6dE9fH0iJ1kL2mN3oP4qR5sT6uV7wX8yZ"; // made up; gitleaks:allow
const OTHER_USER = { ...TEST_USER, id: "2", name: "Other User" };

/** The backend's side: what it was asked to save and delete. */
let saved: Record<string, string>[];
let deleted: string[];

beforeAll(loadAllPages);
beforeEach(() => {
    fakeStorage();
    saved = [];
    deleted = [];
    server.use(
        http.get(`${API}/app-config`, () => appConfigResponse(KEY)),
        http.post(`${API}/me/push-subscriptions`, async ({ request }) => {
            const { data } = (await request.json()) as any;
            expect(data.type).toBe("push-subscriptions");
            saved.push(data.attributes);
            return pushSubscriptionResponse("9", data.attributes.endpoint);
        }),
        http.delete(`${API}/me/push-subscriptions/:id`, ({ params }) => {
            deleted.push(String(params.id));
            return new HttpResponse(null, { status: 204 });
        })
    );
});

afterEach(() => {
    removeFakePush();
});

const choice = (user = TEST_USER) => JSON.parse(localStorage.getItem(choiceKey(user.id)) ?? "{}");
const choose = (value: object, user = TEST_USER) => localStorage.setItem(choiceKey(user.id), JSON.stringify(value));

function open(options: FakePushOptions & { route?: string; data?: Partial<DataState> } = {}) {
    const { route = "/", data = authenticated, ...browser } = options;
    const push = fakePush(browser);
    const start = () => {
        const store = makeStore(data);
        setStore(store);
        return { user: userEvent.setup(), ...renderWithProviders(<App />, { store, route }) };
    };
    return { push, start };
}

/** The browser's `subscribe()` hangs, as a first time in a new profile can for half a minute, until `goOn()`. */
function holdSubscribe(push: ReturnType<typeof fakePush>) {
    const subscribeNow = push.subscribe.getMockImplementation()!;
    let goOn: () => void = () => undefined;
    push.subscribe.mockImplementationOnce(async (options) => {
        await new Promise<void>((resolve) => {
            goOn = resolve;
        });
        return subscribeNow(options);
    });
    return () => goOn();
}

const card = () => screen.queryByRole("complementary", { name: "Push notifications" });
const findCard = () => screen.findByRole("complementary", { name: "Push notifications" });
const button = (name: string) => screen.getByRole("button", { name });
/** Long enough for the page-load work to finish, for a test that something does not happen. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 100)));

describe("web push card: when it shows", () => {
    it("asks a signed-in user, without the browser's own question before they click", async () => {
        const { push, start } = open();
        start();
        expect(await findCard()).toHaveTextContent("Stay updated with push notifications");
        expect(push.requestPermission).not.toHaveBeenCalled();
        expect(push.register).not.toHaveBeenCalled();
    });

    it.each([
        ["to a guest", { data: {} }],
        ["while the session is still being checked", { data: checking }],
        ["when the user blocked notifications for the site", { permission: "denied" as const }],
        ["on the devices page, which has the switch itself", { route: "/account/devices" }],
        ["on the devices page written with a slash at the end", { route: "/account/devices/" }],
    ])("is not shown %s", async (_name, options) => {
        open(options).start();
        await settle();
        expect(card()).toBeNull();
    });

    it("is not shown, and the backend not asked, in a browser without web push", async () => {
        let asked = false;
        server.use(
            http.get(`${API}/app-config`, () => {
                asked = true;
                return appConfigResponse(KEY);
            })
        );
        renderWithProviders(<App />, { store: makeStore(authenticated) });
        await settle();
        expect(card()).toBeNull();
        expect(asked).toBe(false);
    });

    it.each([
        ["has web push switched off", () => appConfigResponse(null)],
        ["doesn't know the endpoint", () => apiError(404, "not_found")],
        ["fails", () => apiError(500, "internal_error")],
    ])("is not shown when the backend %s", async (_name, answer) => {
        server.use(http.get(`${API}/app-config`, answer));
        open().start();
        await settle();
        expect(card()).toBeNull();
    });

    it("is not shown when the browser refuses storage, since a no couldn't be remembered", async () => {
        vi.spyOn(localStorage, "getItem").mockImplementation(() => {
            throw new Error("denied");
        });
        open().start();
        await settle();
        expect(card()).toBeNull();
    });

    it("still shows when the stored choice is unreadable", async () => {
        localStorage.setItem(choiceKey(TEST_USER.id), "{broken");
        open().start();
        expect(await findCard()).toBeInTheDocument();
    });
});

describe("web push card: the answers", () => {
    it("Enable asks the browser, sends the subscription to the backend and says it is on", async () => {
        const { push, start } = open();
        const { user } = start();
        await findCard();

        await user.click(button("Enable"));

        expect(await screen.findByText(/Push notifications are on for this device/)).toBeInTheDocument();
        expect(push.requestPermission).toHaveBeenCalledOnce();
        expect(push.register).toHaveBeenCalledWith("/sw.js", { scope: "/", updateViaCache: "none" });
        expect(push.subscribe).toHaveBeenCalledWith(expect.objectContaining({ userVisibleOnly: true }));
        expect(saved).toEqual([{ endpoint: "https://push.example.com/1", p256dh: "p256dh-key", auth: "auth-secret" }]);
        expect(choice()).toEqual({ optedIn: true });

        await user.click(button("Close"));
        expect(card()).toBeNull();
    });

    it("the confirmation belongs to that click: it doesn't come back at a later sign-in", async () => {
        const { start } = open();
        const { user, store } = start();
        await findCard();
        await user.click(button("Enable"));
        await screen.findByText(/are on for this device/);
        act(() => void store.dispatch(setAuthUnauthenticated()));
        act(() => void store.dispatch(setAuthUser({ user: TEST_USER })));
        await waitFor(() => expect(saved).toHaveLength(2));
        await settle();
        expect(card()).toBeNull();
    });

    it("Not now hides it for today only", async () => {
        const { start } = open();
        const { user, unmount } = start();
        await findCard();
        await user.click(button("Not now"));
        expect(card()).toBeNull();
        expect(choice()).toEqual({ notNowOn: localDay() });
        unmount();

        const again = start();
        await settle();
        expect(card()).toBeNull();
        again.unmount();

        choose({ notNowOn: localDay(new Date(Date.now() - 24 * 60 * 60 * 1000)) });
        start();
        expect(await findCard()).toBeInTheDocument();
    });

    it("Don't ask again hides it for good", async () => {
        const { start } = open();
        const { user, unmount } = start();
        await findCard();
        await user.click(button("Don't ask again"));
        expect(card()).toBeNull();
        expect(choice()).toEqual({ never: true });
        unmount();
        start();
        await settle();
        expect(card()).toBeNull();
    });

    it("one user's no doesn't answer for the next user of the same browser", async () => {
        choose({ never: true });
        open({ data: { auth: { ...authenticated.auth, user: OTHER_USER } } }).start();
        expect(await findCard()).toBeInTheDocument();
    });

    it("an answer given in another tab hides it here too", async () => {
        open().start();
        await findCard();
        choose({ never: true });
        act(() => void window.dispatchEvent(new StorageEvent("storage", { key: choiceKey(TEST_USER.id) })));
        expect(card()).toBeNull();
    });

    it("goes away without subscribing when the user blocks the browser's question", async () => {
        const { push, start } = open({ answer: "denied" });
        const { user } = start();
        await findCard();
        await user.click(button("Enable"));
        await waitFor(() => expect(card()).toBeNull());
        expect(push.subscribe).not.toHaveBeenCalled();
        expect(saved).toEqual([]);
    });

    it("stays when the user closes the browser's question without an answer", async () => {
        const { push, start } = open({ answer: "default" });
        const { user } = start();
        await findCard();
        await user.click(button("Enable"));
        await waitFor(() => expect(button("Enable")).toBeEnabled());
        expect(push.requestPermission).toHaveBeenCalledOnce();
        expect(push.subscribe).not.toHaveBeenCalled();
    });

    it("shows the backend's reason, leaves no half-made subscription and can be tried again", async () => {
        server.use(
            http.post(
                `${API}/me/push-subscriptions`,
                () => apiError(422, "unprocessable_entity", "Endpoint refused."),
                {
                    once: true,
                }
            )
        );
        const { push, start } = open();
        const { user } = start();
        await findCard();
        await user.click(button("Enable"));
        expect(await screen.findByRole("alert")).toHaveTextContent("Endpoint refused.");
        expect(push.state.subscription).toBeNull();
        expect(choice()).toEqual({});

        await user.click(button("Enable"));
        expect(await screen.findByText(/are on for this device/)).toBeInTheDocument();
    });

    it("says so, in plain words, when the browser can't install the worker", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const { start } = open({ installFails: true });
        const { user } = start();
        await findCard();
        await user.click(button("Enable"));
        expect(await screen.findByRole("alert")).toHaveTextContent(PUSH_FAILED);
        expect(saved).toEqual([]);
    });

    it("sends one subscription for two clicks in the same moment", async () => {
        const { push, start } = open();
        start();
        await findCard();
        act(() => {
            button("Enable").click();
            button("Enable").click();
        });
        await screen.findByText(/are on for this device/);
        expect(push.requestPermission).toHaveBeenCalledOnce();
        expect(saved).toHaveLength(1);
    });
});

describe("web push: page load of a user who turned it on", () => {
    it("sends the browser's subscription again (it may be a new session) and doesn't ask", async () => {
        choose({ optedIn: true });
        const { push, start } = open({ permission: "granted" });
        push.alreadySubscribed(KEY);
        start();
        await waitFor(() => expect(saved).toHaveLength(1));
        expect(saved[0]).toMatchObject({ endpoint: "https://push.example.com/earlier" });
        await settle();
        expect(push.subscribe).not.toHaveBeenCalled();
        expect(card()).toBeNull();
    });

    it("makes a new subscription when the browser lost it", async () => {
        choose({ optedIn: true });
        const { start } = open({ permission: "granted" });
        start();
        await waitFor(() => expect(saved).toMatchObject([{ endpoint: "https://push.example.com/1" }]));
    });

    it("replaces a subscription made with an earlier server key", async () => {
        choose({ optedIn: true });
        const { push, start } = open({ permission: "granted" });
        push.alreadySubscribed(OTHER_KEY);
        start();
        await waitFor(() => expect(saved).toMatchObject([{ endpoint: "https://push.example.com/1" }]));
        expect(push.state.subscription?.endpoint).toBe("https://push.example.com/1");
    });

    it("shows the card again when the permission was reset, and never asks the browser by itself", async () => {
        choose({ optedIn: true });
        const { push, start } = open({ permission: "default" });
        start();
        expect(await findCard()).toBeInTheDocument();
        expect(push.requestPermission).not.toHaveBeenCalled();
    });

    it("a subscription left by someone else is dropped for a user who never turned it on", async () => {
        const { push, start } = open({ permission: "granted" });
        push.alreadySubscribed(KEY);
        start();
        await findCard();
        expect(push.state.subscription).toBeNull();
        expect(saved).toEqual([]);
    });
});

describe("web push: nobody signed in means no notifications", () => {
    async function subscribed(options: Parameters<typeof open>[0] = {}) {
        choose({ optedIn: true });
        const opened = open({ permission: "granted", ...options });
        opened.push.alreadySubscribed(KEY);
        opened.push.state.shown = ["Approved"];
        const page = opened.start();
        await waitFor(() => expect(saved).toHaveLength(1));
        return { ...page, push: opened.push };
    }

    it("a logout drops the subscription and clears the notifications on the screen", async () => {
        const { user, push } = await subscribed();
        await user.click(button("Logout"));
        await waitFor(() => expect(push.state.subscription).toBeNull());
        expect(push.state.shown).toEqual([]);
        expect(choice()).toEqual({ optedIn: true }); // back on at this user's next sign-in here
    });

    it("a logout that didn't work keeps it: the user is still signed in", async () => {
        server.use(http.post(`${API}/auth/logout`, () => HttpResponse.error()));
        const { user, push } = await subscribed();
        await user.click(button("Logout"));
        expect(await screen.findByText(/^We couldn't log you out/)).toBeInTheDocument();
        await settle();
        expect(push.state.subscription).not.toBeNull();
    });

    it("so does a session the backend ended", async () => {
        const { store, push } = await subscribed();
        act(() => void store.dispatch(sessionEnded({ notice: null })));
        await waitFor(() => expect(push.state.subscription).toBeNull());
    });

    it("and a guest's page load after the session ran out with no tab open", async () => {
        const { push, start } = open({ permission: "granted", data: {} });
        push.alreadySubscribed(KEY);
        start();
        await waitFor(() => expect(push.state.subscription).toBeNull());
    });

    it.each([
        ["while the session is only being checked", checking],
        ["when that check got no answer", checkFailed],
    ])("keeps it %s", async (_case, data) => {
        const { push, start } = open({ permission: "granted", data });
        push.alreadySubscribed(KEY);
        start();
        await settle();
        expect(push.state.subscription).not.toBeNull();
    });

    it("signing in again on the same page turns it back on for that user", async () => {
        const { store, push } = await subscribed();
        act(() => void store.dispatch(setAuthUnauthenticated()));
        await waitFor(() => expect(push.state.subscription).toBeNull());
        act(() => void store.dispatch(setAuthUser({ user: TEST_USER })));
        await waitFor(() => expect(saved).toHaveLength(2));
        expect(push.state.subscription).not.toBeNull();
    });

    it("signing out while Enable is still running leaves nothing behind", async () => {
        let answer: () => void = () => undefined;
        const held = new Promise<void>((resolve) => {
            answer = resolve;
        });
        let reached = false;
        server.use(
            http.post(`${API}/me/push-subscriptions`, async () => {
                reached = true;
                await held;
                return pushSubscriptionResponse("9", "x");
            })
        );
        const { push, start } = open();
        const { user, store } = start();
        await findCard();
        await user.click(button("Enable"));
        await waitFor(() => expect(reached).toBe(true));
        act(() => void store.dispatch(setAuthUnauthenticated()));
        answer();
        await waitFor(() => expect(push.state.subscription).toBeNull());
        await settle();
        expect(push.state.subscription).toBeNull();
        expect(card()).toBeNull();
    });

    it("signing out while the browser is still subscribing (a first time can take half a minute) leaves nothing behind", async () => {
        const { push, start } = open();
        const { user, store } = start();
        const goOn = holdSubscribe(push);
        await findCard();
        await user.click(button("Enable"));
        await waitFor(() => expect(push.subscribe).toHaveBeenCalled());
        act(() => void store.dispatch(setAuthUnauthenticated()));
        await settle();
        goOn();
        await settle();
        expect(push.subscribe).toHaveResolved();
        expect(push.state.subscription).toBeNull();
        expect(saved).toEqual([]);
        expect(choice()).toEqual({});
    });

    it("and the next user, signed in by then, isn't given it: nothing is sent with their session", async () => {
        const { push, start } = open();
        const { user, store } = start();
        const goOn = holdSubscribe(push);
        await findCard();
        await user.click(button("Enable"));
        await waitFor(() => expect(push.subscribe).toHaveBeenCalled());
        act(() => void store.dispatch(setAuthUnauthenticated()));
        act(() => void store.dispatch(setAuthUser({ user: OTHER_USER })));
        goOn();
        expect(await findCard()).toBeInTheDocument();
        expect(saved).toEqual([]);
        expect(push.state.subscription).toBeNull();
        expect(choice(OTHER_USER)).toEqual({});
    });

    it("the last user's late clean-up doesn't end the next user's own push", async () => {
        choose({ optedIn: true }, OTHER_USER);
        const { push, start } = open();
        const { user, store } = start();
        const goOn = holdSubscribe(push);
        await findCard();
        await user.click(button("Enable"));
        await waitFor(() => expect(push.subscribe).toHaveBeenCalled());
        act(() => void store.dispatch(setAuthUnauthenticated()));
        act(() => void store.dispatch(setAuthUser({ user: OTHER_USER })));
        await settle();
        goOn();
        await waitFor(() => expect(saved).toHaveLength(1));
        await settle();
        expect(push.state.subscription?.endpoint).toBe(saved[0]!.endpoint);
    });

    it("the same goes for the subscription a page load renews", async () => {
        choose({ optedIn: true });
        const { push, start } = open({ permission: "granted" });
        const goOn = holdSubscribe(push);
        const { store } = start();
        await waitFor(() => expect(push.subscribe).toHaveBeenCalled());
        act(() => void store.dispatch(setAuthUnauthenticated()));
        act(() => void store.dispatch(setAuthUser({ user: OTHER_USER })));
        goOn();
        expect(await findCard()).toBeInTheDocument();
        expect(saved).toEqual([]);
        expect(push.state.subscription).toBeNull();
    });

    it("someone else signing in without a sign-out in between ends it, even when the backend then fails", async () => {
        const { store, push } = await subscribed();
        server.use(http.get(`${API}/app-config`, () => apiError(500, "internal_error")));
        act(() => void store.dispatch(setAuthUser({ user: OTHER_USER })));
        await waitFor(() => expect(push.state.subscription).toBeNull());
        expect(push.state.shown).toEqual([]);
    });

    it("and closes the first user's notifications also when the next one has push on too", async () => {
        choose({ optedIn: true }, OTHER_USER);
        const { store, push } = await subscribed();
        act(() => void store.dispatch(setAuthUser({ user: OTHER_USER })));
        await waitFor(() => expect(saved).toHaveLength(2));
        expect(push.state.shown).toEqual([]);
        expect(saved[1]!.endpoint).not.toBe(saved[0]!.endpoint);
    });

    it("a page load drops somebody else's subscription even when the backend fails", async () => {
        server.use(http.get(`${API}/app-config`, () => apiError(500, "internal_error")));
        const { push, start } = open({ permission: "granted" });
        push.alreadySubscribed(KEY);
        start();
        await waitFor(() => expect(push.state.subscription).toBeNull());
    });

    it("a permission question left open by the last user doesn't lock the next user's card", async () => {
        const { push, start } = open();
        const { user, store } = start();
        await findCard();
        push.requestPermission.mockImplementationOnce(() => new Promise(() => undefined));
        act(() => button("Enable").click());
        expect(await screen.findByRole("button", { name: "Enabling…" })).toBeDisabled();
        act(() => void store.dispatch(setAuthUnauthenticated()));
        act(() => void store.dispatch(setAuthUser({ user: OTHER_USER })));
        await findCard();
        await user.click(button("Enable"));
        expect(await screen.findByText(/are on for this device/)).toBeInTheDocument();
        expect(choice(OTHER_USER)).toEqual({ optedIn: true });
    });

    it("answering the browser's question after signing out subscribes nobody", async () => {
        const { push, start } = open();
        const { store } = start();
        await findCard();
        let allow: (p: NotificationPermission) => void = () => undefined;
        push.requestPermission.mockImplementation(
            () =>
                new Promise((resolve) => {
                    allow = resolve;
                })
        );
        act(() => button("Enable").click());
        act(() => void store.dispatch(setAuthUnauthenticated()));
        await act(async () => allow("granted"));
        await settle();
        expect(push.subscribe).not.toHaveBeenCalled();
        expect(saved).toEqual([]);
    });

    it("nor does it when the same user has signed in again by then: that click belonged to the earlier sign-in", async () => {
        const { push, start } = open();
        const { store } = start();
        await findCard();
        let allow: (p: NotificationPermission) => void = () => undefined;
        push.requestPermission.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    allow = resolve;
                })
        );
        act(() => button("Enable").click());
        act(() => void store.dispatch(setAuthUnauthenticated()));
        act(() => void store.dispatch(setAuthUser({ user: TEST_USER })));
        await findCard();
        await act(async () => allow("granted"));
        await settle();
        expect(push.subscribe).not.toHaveBeenCalled();
        expect(saved).toEqual([]);
        expect(choice()).toEqual({});
        expect(button("Enable")).toBeEnabled();
    });

    it("a slow subscription from before the same user signed out and in again isn't saved either", async () => {
        const { push, start } = open();
        const { user, store } = start();
        const goOn = holdSubscribe(push);
        await findCard();
        await user.click(button("Enable"));
        await waitFor(() => expect(push.subscribe).toHaveBeenCalled());
        act(() => void store.dispatch(setAuthUnauthenticated()));
        act(() => void store.dispatch(setAuthUser({ user: TEST_USER })));
        goOn();
        expect(await findCard()).toBeInTheDocument();
        expect(saved).toEqual([]);
        expect(push.state.subscription).toBeNull();
        expect(choice()).toEqual({});
    });
});

describe("web push switch on the devices page", () => {
    const setting = () => screen.findByRole("region", { name: "Push notifications on this device" });

    it("turns push on, also for a user who said Don't ask again", async () => {
        choose({ never: true });
        const { start } = open({ route: "/account/devices" });
        const { user } = start();
        expect(await setting()).toHaveTextContent("Off.");
        await user.click(within(await setting()).getByRole("button", { name: "Turn on" }));
        expect(await within(await setting()).findByRole("button", { name: "Turn off" })).toBeEnabled();
        expect(saved).toHaveLength(1);
        expect(choice()).toEqual({ optedIn: true });
    });

    it.each([
        ["", undefined],
        [", even when the backend can't be told", () => apiError(500, "internal_error")],
    ])("turns it off: deleted at the backend, dropped in the browser, never asked again%s", async (_name, answer) => {
        if (answer) server.use(http.delete(`${API}/me/push-subscriptions/:id`, answer));
        choose({ optedIn: true });
        const { push, start } = open({ route: "/account/devices", permission: "granted" });
        const { user } = start();
        await user.click(await screen.findByRole("button", { name: "Turn off" }));
        expect(await screen.findByRole("button", { name: "Turn on" })).toBeEnabled();
        expect(push.state.subscription).toBeNull();
        if (!answer) expect(deleted).toEqual(["9"]);

        await user.click(screen.getByRole("link", { name: "Home" }));
        await settle();
        expect(card()).toBeNull();
    });

    it("says it is working on it while the push service takes its time (a first time can take half a minute)", async () => {
        const { push, start } = open({ route: "/account/devices" });
        const { user } = start();
        const goOn = holdSubscribe(push);
        await user.click(await screen.findByRole("button", { name: "Turn on" }));
        expect(await screen.findByRole("button", { name: "Turning on…" })).toBeDisabled();
        await waitFor(() => expect(push.subscribe).toHaveBeenCalled());
        goOn();
        expect(await screen.findByRole("button", { name: "Turn off" })).toBeEnabled();
    });

    it("follows a change made in another tab, both ways", async () => {
        open({ route: "/account/devices", permission: "granted" }).start();
        const otherTab = (value: object) => {
            choose(value);
            act(() => void window.dispatchEvent(new StorageEvent("storage", { key: choiceKey(TEST_USER.id) })));
        };
        expect(await setting()).toHaveTextContent("Off.");
        otherTab({ optedIn: true });
        expect(await setting()).toHaveTextContent("On.");
        expect(button("Turn off")).toBeEnabled();
        otherTab({ never: true });
        expect(await setting()).toHaveTextContent("Off.");
        expect(button("Turn on")).toBeEnabled();
    });

    it("explains a block that only the browser's settings can undo, without a button that can't work", async () => {
        open({ route: "/account/devices", permission: "denied" }).start();
        const section = await setting();
        expect(section).toHaveTextContent(PUSH_BLOCKED);
        expect(within(section).queryByRole("button")).toBeNull();
    });

    it("shows why turning on failed", async () => {
        server.use(
            http.post(`${API}/me/push-subscriptions`, () => apiError(422, "unprocessable_entity", "Endpoint refused."))
        );
        const { user } = open({ route: "/account/devices" }).start();
        await user.click(await screen.findByRole("button", { name: "Turn on" }));
        expect(await within(await setting()).findByRole("alert")).toHaveTextContent("Endpoint refused.");
    });

    it("is absent when push can't be offered", async () => {
        server.use(http.get(`${API}/app-config`, () => appConfigResponse(null)));
        open({ route: "/account/devices" }).start();
        await settle();
        expect(screen.queryByRole("region", { name: "Push notifications on this device" })).toBeNull();
    });
});
