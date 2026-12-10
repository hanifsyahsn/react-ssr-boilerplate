import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import PrivateRoute from "./PrivateRoute";
import { authenticated, checking, makeStore, renderWithProviders } from "../test/render";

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
