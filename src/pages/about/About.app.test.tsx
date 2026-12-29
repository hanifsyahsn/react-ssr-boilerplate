import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { loadAllPages } from "../../test/pages";
import { renderWithProviders } from "../../test/render";
import App from "../App";

beforeAll(loadAllPages);

describe("the About page in the app", () => {
    it("is in the navigation, one click away", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => ({ ok: true, json: async () => ({ title: "todo" }) }))
        );
        const { location } = renderWithProviders(<App />);
        await userEvent.click(within(screen.getByRole("navigation")).getByRole("link", { name: "About" }));
        expect(location()).toBe("/about");
        expect(await screen.findByRole("heading", { level: 1, name: "About Page" })).toBeInTheDocument();
        expect(await screen.findByText("todo")).toBeInTheDocument();
    });
});
