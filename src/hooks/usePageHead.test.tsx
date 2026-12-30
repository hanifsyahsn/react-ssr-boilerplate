import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../pages/App";
import { SITE_DESCRIPTION, SITE_NAME } from "../pageTitle";
import { API, apiError, server, setupMswServer } from "../test/mswServer";
import { renderWithProviders } from "../test/render";

// The whole app with the pages of src/test/fixtureRoutes.tsx: `/named/:id` takes its name from the note it shows.

vi.mock("../routes", () => import("../test/fixtureRoutes"));

setupMswServer();

/** The answer for note 8 waits for this. */
let answer8: () => void;
beforeEach(() => {
    const mayAnswer = new Promise<void>((resolve) => {
        answer8 = resolve;
    });
    server.use(
        http.get(`${API}/notes/:id`, async ({ params }) => {
            if (params.id === "8") await mayAnswer;
            if (params.id === "404") return apiError(404, "not_found");
            return HttpResponse.json({
                data: { type: "notes", id: params.id, attributes: { title: `Note ${params.id}` } },
            });
        })
    );
    document.title = "";
    document.head.innerHTML = `<meta name="description" content="" /><meta property="og:title" content="" /><meta property="og:description" content="" />`;
});
afterEach(() => {
    document.head.innerHTML = "";
});

const click = (name: string) => userEvent.click(screen.getByRole("link", { name }));
const meta = (which: string) => document.head.querySelector(`meta[${which}]`)?.getAttribute("content");
const expectName = (name: string) => waitFor(() => expect(document.title).toBe(`${name} · ${SITE_NAME}`));

describe("a page named after its data, in the browser", () => {
    it.each([
        ["", <App key="app" />],
        [
            " (strict mode)",
            <StrictMode key="strict">
                <App />
            </StrictMode>,
        ],
    ])("has the name and the description as soon as the browser has the data%s", async (_mode, ui) => {
        renderWithProviders(ui, { route: "/named/7" });
        expect(document.title).toBe(`Named note · ${SITE_NAME}`);
        expect(meta('name="description"')).toBe("A note with a name of its own.");
        await expectName("Note 7");
        expect(meta('name="description"')).toBe("All about Note 7");
        expect(meta('property="og:title"')).toBe(`Note 7 · ${SITE_NAME}`);
        expect(meta('property="og:description"')).toBe("All about Note 7");
    });

    it("never carries the name of the record before while the next one is on its way", async () => {
        renderWithProviders(<App />, { route: "/named/7" });
        await expectName("Note 7");
        await click("Named 8");
        await expectName("Named note");
        await act(async () => answer8());
        await expectName("Note 8");
    });

    it("leaves nothing of it to the next page, which has no name of its own", async () => {
        renderWithProviders(<App />, { route: "/named/7" });
        await expectName("Note 7");
        await click("Home");
        await screen.findByText("start page");
        expect(document.title).toBe(SITE_NAME);
        expect(meta('name="description"')).toBe(SITE_DESCRIPTION);
    });

    it("keeps its name when the page is opened with the data there already", async () => {
        // On a page change the app sets the title too, after the page has: it must take the page's own along.
        renderWithProviders(<App />, { route: "/" });
        await click("Fixed name");
        await screen.findByText("fixed name page");
        expect(document.title).toBe(`Always the same · ${SITE_NAME}`);
    });

    it("is 'Page not found' when the record doesn't exist", async () => {
        renderWithProviders(<App />, { route: "/named/7" });
        await expectName("Note 7");
        await click("Named 404");
        await expectName("Page not found");
        expect(meta('name="description"')).toBe(SITE_DESCRIPTION);
    });
});
