import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import PrivateRoute from "./PrivateRoute";
import { setStore } from "../store/storeRef";
import { API, apiError, meResponse, server, setupMswServer } from "../test/mswServer";
import { authenticated, checkFailed, checking, makeStore, renderWithProviders } from "../test/render";

setupMswServer();

const guarded = (
    <PrivateRoute>
        <p>secret content</p>
    </PrivateRoute>
);

describe("PrivateRoute", () => {
    it("shows the protected page to an authenticated user", () => {
        const { location } = renderWithProviders(guarded, { store: makeStore(authenticated), route: "/secret" });
        expect(screen.getByText("secret content")).toBeInTheDocument();
        expect(location()).toBe("/secret");
    });

    it("redirects an unauthenticated user to /auth/login", () => {
        const { location } = renderWithProviders(guarded, { route: "/secret", path: "/secret" });
        expect(screen.queryByText("secret content")).not.toBeInTheDocument();
        expect(location()).toBe("/auth/login");
    });

    it("sends a guest to login with the page (query and hash too) as next, so signing in comes back", () => {
        const { location, search } = renderWithProviders(guarded, { route: "/secret?tab=2#top", path: "/secret" });

        expect(location()).toBe("/auth/login");
        expect(new URLSearchParams(search() ?? "").get("next")).toBe("/secret?tab=2#top");
    });

    it("renders nothing and does not redirect while auth is still CHECKING", () => {
        const { location } = renderWithProviders(guarded, { store: makeStore(checking), route: "/secret" });
        expect(screen.queryByText("secret content")).not.toBeInTheDocument();
        expect(location()).toBe("/secret");
    });
});

describe("PrivateRoute when nobody could say whether the visitor is signed in (the backend is down)", () => {
    /** The page after the failed check; "Try again" gets this answer from `me`. */
    function openWith(me: () => Response) {
        server.use(http.get(`${API}/me`, me));
        const store = makeStore(checkFailed);
        setStore(store);
        return {
            user: userEvent.setup(),
            ...renderWithProviders(guarded, { store, route: "/secret", path: "/secret" }),
        };
    }

    it("offers another try instead of the login page, and shows nothing of the page itself", () => {
        const { location } = openWith(() => meResponse());
        expect(screen.getByRole("alert")).toHaveTextContent("We couldn't check whether you are signed in.");
        expect(screen.queryByText("secret content")).not.toBeInTheDocument();
        expect(location()).toBe("/secret");
    });

    it("shows the page once the next try finds the user signed in", async () => {
        const { user, location } = openWith(() => meResponse());
        await user.click(screen.getByRole("button", { name: "Try again" }));
        expect(await screen.findByText("secret content")).toBeInTheDocument();
        expect(location()).toBe("/secret");
    });

    it("keeps offering it while the backend stays down", async () => {
        let asked = 0;
        const { user, location } = openWith(() => {
            asked += 1;
            return HttpResponse.error();
        });
        const said = screen.getByRole("alert");
        await user.click(screen.getByRole("button", { name: "Try again" }));
        await waitFor(() => expect(asked).toBe(1));
        // A new one: a screen reader stays silent about words that were there already.
        await waitFor(() => expect(screen.getByRole("alert")).not.toBe(said));
        await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toHaveFocus());
        await user.click(screen.getByRole("button", { name: "Try again" }));
        await waitFor(() => expect(asked).toBe(2));
        expect(location()).toBe("/secret");
    });

    it("goes to the login page once the backend says the session is over", async () => {
        const { user, location, search } = openWith(() => apiError(401, "session_ended"));
        await user.click(screen.getByRole("button", { name: "Try again" }));
        await waitFor(() => expect(location()).toBe("/auth/login"));
        expect(search()).toBe("?next=%2Fsecret");
    });
});
