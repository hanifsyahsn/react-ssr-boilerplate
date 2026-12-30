import { beforeAll, describe, expect, it } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import App from "./App";
import pkg from "../../package.json";
import { AuthEnums } from "../enums/auth";
import { sessionEnded } from "../store";
import { loadAllPages } from "../test/pages";
import { authenticated, checkFailed, makeStore, renderWithProviders } from "../test/render";
import { API, TEST_LOGIN_CODE, server, setupMswServer } from "../test/mswServer";
import type { RouteContext } from "../types/routing";

// Integration: the real route table rendered through App (nav + routing + auth).
setupMswServer();
beforeAll(loadAllPages);

describe("App navigation bar", () => {
    it("shows Home and a Login link to a logged-out visitor", () => {
        renderWithProviders(<App />);
        const nav = screen.getByRole("navigation");
        expect(within(nav).getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
        expect(within(nav).getByRole("link", { name: "Login" })).toHaveAttribute("href", "/auth/login");
        expect(within(nav).queryByRole("button", { name: "Logout" })).not.toBeInTheDocument();
    });

    it("greets a logged-in user by name and offers Logout instead of Login", () => {
        renderWithProviders(<App />, { store: makeStore(authenticated) });
        const nav = screen.getByRole("navigation");
        expect(nav).toHaveTextContent("Hi, Demo User");
        expect(within(nav).getByRole("button", { name: "Logout" })).toBeInTheDocument();
        expect(within(nav).queryByRole("link", { name: "Login" })).not.toBeInTheDocument();
    });

    it("offers Change password to a logged-in user only", () => {
        renderWithProviders(<App />, { store: makeStore(authenticated) });
        expect(within(screen.getByRole("navigation")).getByRole("link", { name: "Change password" })).toHaveAttribute(
            "href",
            "/account/password"
        );
    });

    it("has no Change password link for a logged-out visitor", () => {
        renderWithProviders(<App />);
        expect(within(screen.getByRole("navigation")).queryByRole("link", { name: "Change password" })).toBeNull();
    });

    it("has no Devices link for a logged-out visitor", () => {
        renderWithProviders(<App />);
        expect(within(screen.getByRole("navigation")).queryByRole("link", { name: "Devices" })).toBeNull();
    });

    it("links a logged-in user to their signed-in devices", () => {
        renderWithProviders(<App />, { store: makeStore(authenticated) });
        expect(within(screen.getByRole("navigation")).getByRole("link", { name: "Devices" })).toHaveAttribute(
            "href",
            "/account/devices"
        );
    });

    it("starts fresh after Logout on a protected page: login doesn't lead back to it", async () => {
        const { location, search } = renderWithProviders(<App />, {
            store: makeStore(authenticated),
            route: "/account/password",
        });
        await userEvent.setup().click(screen.getByRole("button", { name: "Logout" }));
        expect(await screen.findByRole("heading", { name: "Login" })).toBeInTheDocument();
        expect(location()).toBe("/auth/login");
        expect(search()).toBe("");
    });

    it("logs the user out and sends them to the login page when Logout is clicked", async () => {
        const { store, location } = renderWithProviders(<App />, { store: makeStore(authenticated) });

        await userEvent.setup().click(screen.getByRole("button", { name: "Logout" }));

        await waitFor(() => expect(location()).toBe("/auth/login"));
        expect(store.getState().data.auth.status).toBe(AuthEnums.UNAUTHENTICATED);
        expect(screen.getByRole("heading", { name: "Login" })).toBeInTheDocument();
    });

    it("says so when the logout didn't reach the server, stays on the page, and works at the next try", async () => {
        server.use(http.post(`${API}/auth/logout`, () => HttpResponse.error(), { once: true }));
        const { store, location } = renderWithProviders(<App />, { store: makeStore(authenticated), route: "/" });
        const user = userEvent.setup();

        await user.click(screen.getByRole("button", { name: "Logout" }));

        expect(await screen.findByRole("alert")).toHaveTextContent(
            "We couldn't log you out: you are still signed in. Please try again."
        );
        await act(() => new Promise((resolve) => setTimeout(resolve, 100))); // a page change would come a moment later
        expect(store.getState().data.auth.status).toBe(AuthEnums.AUTHENTICATED);
        expect(location()).toBe("/");

        await user.click(screen.getByRole("button", { name: "Logout" }));

        expect(await screen.findByRole("heading", { name: "Login" })).toBeInTheDocument();
        expect(store.getState().data.auth.status).toBe(AuthEnums.UNAUTHENTICATED);
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("covers the page while the logout runs", async () => {
        let answer: () => void = () => undefined;
        let sent = 0;
        server.use(
            http.post(`${API}/auth/logout`, async () => {
                sent += 1;
                await new Promise<void>((resolve) => {
                    answer = resolve;
                });
                return new HttpResponse(null, { status: 204 });
            })
        );
        renderWithProviders(<App />, { store: makeStore(authenticated) });
        await userEvent.setup().click(screen.getByRole("button", { name: "Logout" }));

        await waitFor(() => expect(sent).toBe(1));
        expect(screen.getByRole("status")).toHaveTextContent("Loading…");

        answer();
        expect(await screen.findByRole("heading", { name: "Login" })).toBeInTheDocument();
        expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
    });

    it("puts the focus on the page's heading when 'Try again' finds the user signed in", async () => {
        renderWithProviders(<App />, { store: makeStore(checkFailed), route: "/account/password" });
        await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
        const heading = await screen.findByRole("heading", { level: 1, name: "Change password" });
        await waitFor(() => expect(heading).toHaveFocus());
    });

    it("navigates between pages client-side when nav links are clicked", async () => {
        const user = userEvent.setup();
        const { location } = renderWithProviders(<App />);

        await user.click(screen.getByRole("link", { name: "Login" }));
        expect(location()).toBe("/auth/login");
        expect(screen.getByRole("heading", { name: "Login" })).toBeInTheDocument();

        await user.click(screen.getByRole("link", { name: "Home" }));
        expect(screen.getByRole("heading", { name: "Home" })).toBeInTheDocument();
    });
});

describe("App routing", () => {
    it.each([
        ["/", "Home"],
        ["/auth/login", "Login"],
        ["/auth/register", "Create an account"],
        ["/does/not/exist", "404 - Page Not Found"],
    ])("renders the page registered for %s", (route, heading) => {
        renderWithProviders(<App />, { route });
        expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument();
    });

    it("sends a guest who opens /account/password to the login page", () => {
        const { location } = renderWithProviders(<App />, { route: "/account/password" });

        expect(location()).toBe("/auth/login");
        expect(screen.getByRole("heading", { name: "Login" })).toBeInTheDocument();
        expect(screen.queryByRole("heading", { name: "Change password" })).toBeNull();
    });

    it("shows the change password page to a signed-in user at /account/password", () => {
        const { location } = renderWithProviders(<App />, {
            store: makeStore(authenticated),
            route: "/account/password",
        });

        expect(location()).toBe("/account/password");
        expect(screen.getByRole("heading", { name: "Change password" })).toBeInTheDocument();
    });

    it("sends a guest who opens /account/devices to the login page", () => {
        const { location } = renderWithProviders(<App />, { route: "/account/devices" });

        expect(location()).toBe("/auth/login");
        expect(screen.queryByRole("heading", { name: "Signed-in devices" })).toBeNull();
    });

    it("shows the devices page to a signed-in user at /account/devices", async () => {
        renderWithProviders(<App />, { store: makeStore(authenticated), route: "/account/devices" });

        expect(screen.getByRole("heading", { name: "Signed-in devices" })).toBeInTheDocument();
        expect(await screen.findByText("Safari on iPhone")).toBeInTheDocument();
    });

    it("a guest sent from /account/devices to login lands back on the devices page after signing in", async () => {
        const { location } = renderWithProviders(<App />, { route: "/account/devices" });
        expect(location()).toBe("/auth/login");
        const user = userEvent.setup();

        await user.type(screen.getByLabelText("Email"), "demo@example.com");
        await user.type(screen.getByLabelText("Password"), "password123");
        await user.click(screen.getByRole("button", { name: "Log in" }));
        await user.type(await screen.findByLabelText("Sign-in code"), TEST_LOGIN_CODE);
        await user.click(screen.getByRole("button", { name: "Verify" }));

        await waitFor(() => expect(location()).toBe("/account/devices"));
        expect(await screen.findByText("Safari on iPhone")).toBeInTheDocument();
    });

    it("an ended session on a protected page goes to login, and signing in comes back to it", async () => {
        const store = makeStore(authenticated);
        const { location, search } = renderWithProviders(<App />, { store, route: "/account/password" });

        act(() => {
            store.dispatch(sessionEnded({ notice: null }));
        });

        expect(location()).toBe("/auth/login");
        expect(new URLSearchParams(search() ?? "").get("next")).toBe("/account/password");
    });

    it("passes the route context to pages so the server learns about a 404", () => {
        const context: RouteContext = {};
        renderWithProviders(<App context={context} />, { route: "/nope" });
        expect(context.status).toBe(404);
    });
});

describe("App footer (AD-13)", () => {
    it("shows the version from package.json in the footer", () => {
        renderWithProviders(<App />);
        expect(screen.getByRole("contentinfo")).toHaveTextContent(`Version ${pkg.version}`);
    });

    it("shows the same version to a logged-in user on another page", () => {
        renderWithProviders(<App />, { store: makeStore(authenticated), route: "/account/password" });
        expect(screen.getByRole("contentinfo")).toHaveTextContent(`Version ${pkg.version}`);
    });
});
