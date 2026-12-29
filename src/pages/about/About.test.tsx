import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_ERROR_MESSAGE } from "../../service/jsonApi";
import { makeStore, renderWithProviders } from "../../test/render";
import About, { ABOUT_URL } from "./About";

function stubFetch(impl: () => Promise<unknown>) {
    const fetchMock = vi.fn(impl);
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
}

describe("About page", () => {
    it("shows what the server loaded and doesn't ask for it again", () => {
        const fetchMock = stubFetch(() => new Promise(() => {}));
        renderWithProviders(<About />, {
            store: makeStore({ pageData: { about: { title: "from the server" } }, pageDataOf: "/" }),
        });
        expect(screen.getByRole("heading", { name: "About Page" })).toBeInTheDocument();
        expect(screen.getByText("from the server")).toBeInTheDocument();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("loads the demo data itself after a page change inside the app", async () => {
        const fetchMock = stubFetch(() => Promise.resolve({ ok: true, json: async () => ({ title: "fresh title" }) }));
        renderWithProviders(<About />);
        expect(await screen.findByText("fresh title")).toBeInTheDocument();
        // Not /api: that path belongs to the backend.
        expect(fetchMock).toHaveBeenCalledExactlyOnceWith(ABOUT_URL, { signal: expect.any(AbortSignal) });
    });

    it.each([
        ["can't be reached", () => Promise.reject(new Error("offline"))],
        ["answers with an error", () => Promise.resolve({ ok: false, status: 503, json: async () => ({}) })],
    ])("says so when the demo data %s", async (_what, answer) => {
        stubFetch(answer);
        renderWithProviders(<About />);
        expect(await screen.findByRole("alert")).toHaveTextContent(DEFAULT_ERROR_MESSAGE);
    });
});
