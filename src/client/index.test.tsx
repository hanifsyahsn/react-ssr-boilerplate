import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, setAuthUnauthenticated } from "../store";
import { meResponse } from "../test/mswServer";
import { renderAppHtml } from "../server/render";
import { bootClient, removePage, serverRender } from "../test/hydrate";
import { loadAllPages } from "../test/pages";
import { AuthEnums } from "../enums/auth";
import { TEST_USER } from "../test/render";
import { http } from "msw";
import { API, apiError, server, setupMswServer } from "../test/mswServer";
import { EARLY_INPUT_SCRIPT } from "../server/boot";

// Integration: HTML rendered by the server tree is hydrated by the real client
// entry. Catches the two trees drifting apart (hydration mismatch).
setupMswServer();

describe("client entry (hydration)", () => {
    let consoleError: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        vi.resetModules();
        consoleError = vi.spyOn(console, "error");
    });
    beforeAll(async () => {
        await loadAllPages(); // the server's side; the client entry loads its own page
        // The HTML shell's inline <head> script; its listeners stay on the document like in a browser.
        new Function(EARLY_INPUT_SCRIPT)();
    });
    afterEach(removePage);

    it.each([
        ["/", false],
        ["/", true],
        ["/auth/login", false],
        ["/not-a-page", false],
    ])("hydrates the server HTML for %s (logged in: %s) without a mismatch", async (url, loggedIn) => {
        serverRender(url, loggedIn);
        // Hydration adopts the server's DOM nodes; on a mismatch React throws
        // them away and client-renders new ones (and reports a recoverable error).
        const serverNodes = Array.from(document.querySelectorAll("#root *"));
        const reported: unknown[] = [];
        const onError = (e: ErrorEvent) => reported.push(e.error ?? e.message);
        window.addEventListener("error", onError);

        try {
            await bootClient();
        } finally {
            window.removeEventListener("error", onError);
        }

        expect(serverNodes.length).toBeGreaterThan(0);
        expect(serverNodes.every((node) => node.isConnected)).toBe(true);
        expect(reported).toEqual([]);
        expect(consoleError.mock.calls.filter((args: unknown[]) => /hydrat/i.test(args.map(String).join(" ")))).toEqual(
            []
        );
    });

    it("hydrates the login page rendered in mock mode with the demo hint, using window.__APP_CONFIG__ (AD-29)", async () => {
        const store = createStore();
        store.dispatch(setAuthUnauthenticated());
        document.body.innerHTML = `<div id="server-loader"></div><div id="root">${renderAppHtml("/auth/login", store, {}, { mockAuth: true })}</div>`;
        window.__PRELOADED_STATE__ = store.getState();
        window.__APP_CONFIG__ = { mockAuth: true };
        window.history.pushState({}, "", "/auth/login");
        const hint = screen.getByText(/Demo credentials/);
        const reported: unknown[] = [];
        const onError = (e: ErrorEvent) => reported.push(e.error ?? e.message);
        window.addEventListener("error", onError);

        try {
            await bootClient();
        } finally {
            window.removeEventListener("error", onError);
        }

        expect(hint.isConnected).toBe(true); // the server's node was adopted, not replaced
        expect(reported).toEqual([]);
        expect(consoleError.mock.calls.filter((args: unknown[]) => /hydrat/i.test(args.map(String).join(" ")))).toEqual(
            []
        );
    });

    it("seeds the client store from window.__PRELOADED_STATE__ instead of refetching", async () => {
        serverRender("/", true);
        const store = await bootClient();
        expect(store.getState().data.auth).toEqual({ user: TEST_USER, status: AuthEnums.AUTHENTICATED });
    });

    it("finishes a session the server left CHECKING: refreshes, loads the user and shows them logged in", async () => {
        let meCalls = 0;
        server.use(
            http.get(`${API}/me`, () => {
                meCalls += 1;
                return meCalls === 1 ? apiError(401, "unauthorized") : meResponse();
            })
        );
        serverRender("/", "checking");
        const store = await bootClient();

        await waitFor(() =>
            expect(store.getState().data.auth).toEqual({ user: TEST_USER, status: AuthEnums.AUTHENTICATED })
        );
        expect(meCalls).toBe(2); // 401 -> refresh -> retry
    });

    it.each([
        ["/", "Home"],
        ["/account/devices", "We can't open this page right now"],
    ])("takes over the server's HTML for %s also when that check fails at once (offline)", async (url, heading) => {
        vi.spyOn(await import("../service/authApi"), "fetchMe").mockRejectedValue(new Error("offline"));
        serverRender(url, "checking");
        const serverNodes = Array.from(document.querySelectorAll("#root *"));
        const onError = vi.fn();
        window.addEventListener("error", onError);

        const store = await bootClient();
        window.removeEventListener("error", onError);

        expect(store.getState().data.auth.status).toBe(AuthEnums.CHECK_FAILED);
        expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(heading);
        expect(serverNodes.length).toBeGreaterThan(0);
        expect(serverNodes.every((node) => node.isConnected)).toBe(true);
        expect(onError).not.toHaveBeenCalled();
    });

    it("does not call the backend on boot when the server already resolved the session", async () => {
        let meCalls = 0;
        server.use(
            http.get(`${API}/me`, () => {
                meCalls += 1;
                return meResponse();
            })
        );
        serverRender("/", true);
        await bootClient();
        expect(meCalls).toBe(0);
    });

    it("registers the store for the API client, so a failed session refresh logs the user out", async () => {
        server.use(
            http.get(`${API}/things`, () => apiError(401, "unauthorized")),
            http.post(`${API}/auth/refresh`, () => apiError(401, "session_expired"))
        );
        serverRender("/", true);
        const store = await bootClient();
        const { default: api } = await import("../service/api");

        await act(async () => {
            await api.get("/things").catch(() => undefined);
        });

        expect(store.getState().data.auth.status).toBe(AuthEnums.UNAUTHENTICATED);
        expect(screen.getByRole("link", { name: "Login" })).toBeInTheDocument();
    });

    it("is interactive after hydration (client-side navigation works)", async () => {
        serverRender("/");
        await bootClient();
        await userEvent.setup().click(screen.getByRole("link", { name: "Login" }));
        expect(screen.getByRole("heading", { name: "Login" })).toBeInTheDocument();
    });

    it("lifts the server loader once hydration has committed, without a timer", async () => {
        serverRender("/");
        expect(document.getElementById("server-loader")).not.toBeNull();
        await bootClient();
        expect(document.getElementById("server-loader")).toBeNull();
    });

    it("tells the HTML shell's early-tap script that React now listens", async () => {
        serverRender("/");
        await bootClient();
        expect(window.__reactListening).toBe(true);
    });

    it("replays a tap made before React listened: Logout tapped during the load still logs the user out", async () => {
        let logouts = 0;
        server.use(
            http.post(`${API}/auth/logout`, () => {
                logouts += 1;
                return new Response(null, { status: 204 });
            })
        );
        serverRender("/", true);
        screen.getByRole("button", { name: "Logout" }).click(); // server HTML, no React yet: nothing happens

        expect(logouts).toBe(0);
        const store = await bootClient();

        await waitFor(() => expect(store.getState().data.auth.status).toBe(AuthEnums.UNAUTHENTICATED));
        expect(logouts).toBe(1);
        expect(window.__earlyTap).toBeUndefined();
    });

    it("signs in with what was typed before React listened: Log in tapped during the load sends the typed email and password", async () => {
        const sent: unknown[] = [];
        server.events.on("request:start", async ({ request }) => {
            if (request.url.endsWith("/auth/login")) sent.push(await request.clone().json());
        });
        serverRender("/auth/login");
        // Server HTML, no React yet: the browser types into the plain fields, the tap does nothing
        (screen.getByLabelText("Email") as HTMLInputElement).value = "demo@example.com";
        (screen.getByLabelText("Password") as HTMLInputElement).value = "password123";
        screen.getByRole("button", { name: "Log in" }).click();

        await bootClient();

        expect(await screen.findByLabelText("Sign-in code")).toBeInTheDocument(); // step 2: the backend accepted them
        expect(sent).toEqual([
            { data: { type: "sessions", attributes: { email: "demo@example.com", password: "password123" } } },
        ]);
        server.events.removeAllListeners();
    });

    it("remembers the device when 'Remember this device' was ticked before React listened", async () => {
        const sent: unknown[] = [];
        server.events.on("request:start", async ({ request }) => {
            if (request.url.endsWith("/auth/login")) sent.push(await request.clone().json());
        });
        serverRender("/auth/login");
        (screen.getByLabelText("Email") as HTMLInputElement).value = "demo@example.com";
        (screen.getByLabelText("Password") as HTMLInputElement).value = "password123";
        screen.getByRole("checkbox", { name: "Remember this device" }).click();
        screen.getByRole("button", { name: "Log in" }).click();

        await bootClient();

        expect(await screen.findByLabelText("Sign-in code")).toBeInTheDocument();
        expect(sent).toEqual([
            {
                data: {
                    type: "sessions",
                    attributes: { email: "demo@example.com", password: "password123", trust_device: true },
                },
            },
        ]);
        server.events.removeAllListeners();
    });

    it("does not crash if the server loader is not on the page", async () => {
        serverRender("/");
        document.getElementById("server-loader")!.remove();
        await expect(bootClient()).resolves.toBeDefined();
        expect(screen.getByRole("link", { name: "Login" })).toBeInTheDocument();
    });
});
