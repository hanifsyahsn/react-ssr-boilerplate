import { describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import DevicesPage, {
    LOADING_DEVICES,
    NO_OTHER_DEVICES,
    alreadySignedOutMessage,
    signedOutMessage,
} from "./DevicesPage";
import { AuthEnums } from "../../enums/auth";
import { setStore } from "../../store/storeRef";
import { API, TEST_DEVICES, apiError, devicesResponse, server, setupMswServer } from "../../test/mswServer";
import { authenticated, makeStore, renderWithProviders } from "../../test/render";

// Integration: DevicesPage -> authApi -> axios (with its 401 refresh) -> (fake) backend.
setupMswServer();

const [THIS_DEVICE, PHONE] = TEST_DEVICES;
const LAPTOP = {
    ...PHONE,
    id: "33333333-3333-4333-8333-333333333333",
    user_agent: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
    trusted: false,
    expires_at: "2026-12-12T07:00:00Z",
};

function renderPage() {
    return renderWithProviders(<DevicesPage />, { route: "/account/devices", store: makeStore(authenticated) });
}

/** The list item of the device with this name, once the list is on screen. */
async function row(name: string) {
    const list = await screen.findByRole("list", { name: "Signed-in devices" });
    const item = within(list)
        .getAllByRole("listitem")
        .find((li) => within(li).queryByText(name));
    if (!item) throw new Error(`no row named ${name}`);
    return item;
}

/** Records the ids the page asks to sign out and answers each with `answer`. */
function watchSignOuts(answer: () => Response | Promise<Response> = () => new HttpResponse(null, { status: 204 })) {
    const ids: string[] = [];
    server.use(
        http.delete(`${API}/me/sessions/:id`, ({ params }) => {
            ids.push(String(params.id));
            return answer();
        })
    );
    return ids;
}

describe("DevicesPage: the list", () => {
    it("says it is loading, then lists every signed-in device by a short name", async () => {
        renderPage();

        expect(screen.getByText(LOADING_DEVICES)).toBeInTheDocument();
        expect(await row("Edge on Windows")).toBeInTheDocument();
        expect(await row("Safari on iPhone")).toBeInTheDocument();
        expect(screen.queryByText(LOADING_DEVICES)).toBeNull();
    });

    it("keeps the full user agent on the name for hovering", async () => {
        renderPage();

        expect(within(await row("Safari on iPhone")).getByText("Safari on iPhone")).toHaveAttribute(
            "title",
            PHONE.user_agent
        );
    });

    it("labels this device and offers no Sign out on it", async () => {
        renderPage();
        const mine = await row("Edge on Windows");

        expect(within(mine).getByText("This device")).toBeInTheDocument();
        expect(within(mine).queryByRole("button")).toBeNull();
        expect(within(await row("Safari on iPhone")).getByRole("button", { name: "Sign out" })).toBeEnabled();
    });

    it("shows this device first even when the backend lists it later", async () => {
        server.use(http.get(`${API}/me/sessions`, () => devicesResponse([PHONE, THIS_DEVICE])));
        renderPage();

        await row("Edge on Windows");
        const names = screen.getAllByRole("listitem").map((li) => li.querySelector(".device-name span")?.textContent);
        expect(names).toEqual(["Edge on Windows", "Safari on iPhone"]);
    });

    it("shows the IP, the last use and the sign-in time of each device", async () => {
        renderPage();
        const phone = await row("Safari on iPhone");

        expect(phone).toHaveTextContent(`IP ${PHONE.client_ip}`);
        const times = [...phone.querySelectorAll("time")].map((t) => t.getAttribute("datetime"));
        expect(times).toEqual([PHONE.last_used_at, PHONE.created_at]);
    });

    it("shows the dates in the browser's language and time zone, not as the backend's ISO text", async () => {
        renderPage();
        const phone = await row("Safari on iPhone");
        const format = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

        const shown = [...phone.querySelectorAll("time")].map((t) => t.textContent);
        expect(shown).toEqual([format.format(new Date(PHONE.last_used_at)), format.format(new Date(PHONE.created_at))]);
    });

    it("says a remembered device stays signed in, and when another one signs out by itself", async () => {
        renderPage();

        expect(await row("Safari on iPhone")).toHaveTextContent("Remembered, stays signed in");
        const mine = await row("Edge on Windows");
        expect(mine).toHaveTextContent("Signs out by itself");
        expect(mine.querySelector(`time[datetime="${THIS_DEVICE.expires_at}"]`)).not.toBeNull();
    });

    it("names a client it can't recognise an unknown device", async () => {
        server.use(http.get(`${API}/me/sessions`, () => devicesResponse([THIS_DEVICE, { ...PHONE, user_agent: "" }])));
        renderPage();

        const unknown = await row("Unknown device");
        expect(within(unknown).getByText("Unknown device")).not.toHaveAttribute("title");
    });

    it("says no other device is signed in when this is the only one", async () => {
        server.use(http.get(`${API}/me/sessions`, () => devicesResponse([THIS_DEVICE])));
        renderPage();

        expect(await screen.findByText(NO_OTHER_DEVICES)).toBeInTheDocument();
    });

    it("shows a failed load with Try again, which loads the list", async () => {
        let fail = true;
        server.use(
            http.get(`${API}/me/sessions`, () =>
                fail
                    ? apiError(500, "internal_error", "Something went wrong.", "Internal Server Error")
                    : devicesResponse()
            )
        );
        renderPage();

        expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong.");
        fail = false;
        await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));

        expect(await row("Safari on iPhone")).toBeInTheDocument();
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("an expired access token is refreshed once and the list loaded, not shown as an error", async () => {
        let refreshes = 0;
        let fresh = false;
        server.use(
            http.get(`${API}/me/sessions`, () =>
                fresh ? devicesResponse() : apiError(401, "unauthorized", "Token expired.")
            ),
            http.post(`${API}/auth/refresh`, () => {
                refreshes += 1;
                fresh = true;
                return HttpResponse.json({ meta: {} });
            })
        );
        renderPage();

        expect(await row("Safari on iPhone")).toBeInTheDocument();
        expect(refreshes).toBe(1);
        expect(screen.queryByRole("alert")).toBeNull();
    });
});

describe("DevicesPage: signing a device out", () => {
    it("signs the device out at once, removes its row and says so", async () => {
        const ids = watchSignOuts();
        renderPage();

        await userEvent.setup().click(within(await row("Safari on iPhone")).getByRole("button", { name: "Sign out" }));

        expect(await screen.findByText(signedOutMessage("Safari on iPhone"))).toBeInTheDocument();
        expect(ids).toEqual([PHONE.id]);
        expect(screen.queryByText("Safari on iPhone")).toBeNull();
        expect(screen.getByText("Edge on Windows")).toBeInTheDocument();
        expect(screen.getByText(NO_OTHER_DEVICES)).toBeInTheDocument();
    });

    it("removes a device that was already signed out (404) and says so", async () => {
        watchSignOuts(() => apiError(404, "not_found", "That session doesn't exist.", "Not Found"));
        renderPage();

        await userEvent.setup().click(within(await row("Safari on iPhone")).getByRole("button", { name: "Sign out" }));

        expect(await screen.findByText(alreadySignedOutMessage("Safari on iPhone"))).toBeInTheDocument();
        expect(screen.queryByText("Safari on iPhone")).toBeNull();
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("keeps the row and shows the error when the sign-out fails; trying again clears it", async () => {
        let fail = true;
        const ids = watchSignOuts(() =>
            fail
                ? apiError(500, "internal_error", "Something went wrong.", "Internal Server Error")
                : new HttpResponse(null, { status: 204 })
        );
        renderPage();
        const user = userEvent.setup();

        await user.click(within(await row("Safari on iPhone")).getByRole("button", { name: "Sign out" }));

        expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong.");
        const button = within(await row("Safari on iPhone")).getByRole("button", { name: "Sign out" });
        expect(button).toBeEnabled();
        fail = false;
        await user.click(button);
        expect(await screen.findByText(signedOutMessage("Safari on iPhone"))).toBeInTheDocument();
        expect(ids).toHaveLength(2);
        expect(screen.queryByRole("alert")).toBeNull();
    });

    it("two clicks in the same tick send one sign-out", async () => {
        const ids = watchSignOuts();
        renderPage();
        const button = within(await row("Safari on iPhone")).getByRole("button", { name: "Sign out" });

        act(() => {
            fireEvent.click(button);
            fireEvent.click(button);
        });

        expect(await screen.findByText(signedOutMessage("Safari on iPhone"))).toBeInTheDocument();
        expect(ids).toEqual([PHONE.id]);
    });

    it("signs out one device at a time: every Sign out waits while one runs", async () => {
        server.use(http.get(`${API}/me/sessions`, () => devicesResponse([THIS_DEVICE, PHONE, LAPTOP])));
        let finish: () => void = () => {};
        const ids = watchSignOuts(
            () =>
                new Promise<Response>((resolve) => {
                    finish = () => resolve(new HttpResponse(null, { status: 204 }));
                })
        );
        renderPage();
        const user = userEvent.setup();
        const phoneButton = within(await row("Safari on iPhone")).getByRole("button", { name: "Sign out" });

        await user.click(phoneButton);

        expect(within(await row("Safari on iPhone")).getByRole("button", { name: "Signing out…" })).toBeDisabled();
        expect(within(await row("Firefox on Linux")).getByRole("button", { name: "Sign out" })).toBeDisabled();
        finish();
        expect(await screen.findByText(signedOutMessage("Safari on iPhone"))).toBeInTheDocument();
        expect(ids).toEqual([PHONE.id]);
        expect(within(await row("Firefox on Linux")).getByRole("button", { name: "Sign out" })).toBeEnabled();
    });

    it("an ended session signs out here (the page's guard then goes to login)", async () => {
        watchSignOuts(() => apiError(401, "session_ended", "Your session has ended. Please sign in again."));
        const { store } = renderPage();
        setStore(store); // the axios interceptor signs out through the app's store, as the client entry wires it

        await userEvent.setup().click(within(await row("Safari on iPhone")).getByRole("button", { name: "Sign out" }));

        await waitFor(() => expect(store.getState().data.auth.status).toBe(AuthEnums.UNAUTHENTICATED));
    });

    it("the Sign out button is described by its device's name", async () => {
        renderPage();

        expect(
            within(await row("Safari on iPhone")).getByRole("button", { name: "Sign out" })
        ).toHaveAccessibleDescription(/Safari on iPhone/);
    });
});
