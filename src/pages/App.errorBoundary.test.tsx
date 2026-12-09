import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { renderWithProviders } from "../test/render";
import { ERROR_TITLE } from "../components/error-screen";

// AD-28 through the real App: its fixture route table has a page that throws
// (/crash) and a "*" fallback page.
vi.mock("../routes", () => import("../test/fixtureRoutes"));

afterEach(() => vi.restoreAllMocks());

describe("App with a page that crashes (AD-28)", () => {
    it("shows the error screen in place of the page, and keeps the nav bar", () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        renderWithProviders(<App />, { route: "/crash" });

        expect(screen.getByRole("heading", { name: ERROR_TITLE })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
        expect(within(screen.getByRole("navigation")).getByRole("link", { name: "Home" })).toBeInTheDocument();
        expect(document.body).not.toHaveTextContent("render exploded");
    });

    it("leaves the crashed page through the nav bar and renders the next page", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const { location } = renderWithProviders(<App />, { route: "/crash" });

        await userEvent.setup().click(screen.getByRole("link", { name: "About" }));

        expect(location()).toBe("/about");
        expect(screen.queryByRole("heading", { name: ERROR_TITLE })).not.toBeInTheDocument();
        expect(screen.getByText("fallback")).toBeInTheDocument();
    });
});
