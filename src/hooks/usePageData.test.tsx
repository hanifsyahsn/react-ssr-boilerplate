import { SITE_NAME } from "../pageTitle";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { StrictMode } from "react";
import { Link, Route, Routes, useNavigate } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../pages/App";
import { JsonApiError } from "../service/jsonApi";
import { API, apiError, server, setupMswServer } from "../test/mswServer";
import { makeStore, renderWithProviders } from "../test/render";
import { usePageData } from "./usePageData";

// The whole app with the pages of src/test/fixtureRoutes.tsx: `/notes/:id` shows one record from the backend.

vi.mock("../routes", () => import("../test/fixtureRoutes"));

setupMswServer();

let asked: string[];
beforeEach(() => {
    asked = [];
    server.use(
        http.get(`${API}/notes/:id`, ({ params }) => {
            asked.push(String(params.id));
            return HttpResponse.json({
                data: { type: "notes", id: params.id, attributes: { title: `Note ${params.id} from the browser` } },
            });
        })
    );
});

const missing = () =>
    server.use(
        http.get(`${API}/notes/8`, () => {
            asked.push("8");
            return apiError(404, "not_found");
        })
    );
const click = (role: string, name: string) => userEvent.click(screen.getByRole(role, { name }));
const heading = (name: string) => screen.findByRole("heading", { level: 1, name });
/** The browser's own back button. */
function Back() {
    const navigate = useNavigate();
    return (
        <button type="button" onClick={() => navigate(-1)}>
            Back
        </button>
    );
}
const withBack = (
    <>
        <App />
        <Back />
    </>
);
const fromServer = (address = "/notes/7") =>
    makeStore({ pageData: { "note:7": { title: "Note 7 from the server" } }, pageDataOf: address });

describe("the data the server put in the page", () => {
    it.each([
        ["", <App key="app" />],
        [
            " (strict mode)",
            <StrictMode key="strict">
                <App />
            </StrictMode>,
        ],
    ])("is shown at once and not asked for again%s", async (_mode, ui) => {
        const { store } = renderWithProviders(ui, { store: fromServer(), route: "/notes/7" });
        expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Note 7 from the server");
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(asked).toEqual([]);
        expect(store.getState().data.pageData).toEqual({}); // the page holds it now
    });

    it("is asked for again when the page reloads it", async () => {
        renderWithProviders(<App />, { store: fromServer(), route: "/notes/7" });
        await click("button", "Load again");
        await heading("Note 7 from the browser");
        expect(asked).toEqual(["7"]);
    });

    it.each(["Note 8", "Elsewhere"])(
        "is asked for again when the visitor went to '%s' and comes back",
        async (link) => {
            renderWithProviders(withBack, { store: fromServer(), route: "/notes/7" });
            await click("link", link);
            await waitFor(() => expect(screen.queryByText("Note 7 from the server")).not.toBeInTheDocument());
            await click("button", "Back");
            await heading("Note 7 from the browser");
            expect(asked.filter((id) => id === "7")).toHaveLength(1);
        }
    );

    it("belongs to its own record: another one is loaded", async () => {
        renderWithProviders(<App />, { store: fromServer(), route: "/notes/7" });
        await click("link", "Note 8");
        await heading("Note 8 from the browser");
        expect(asked).toEqual(["8"]);
    });

    it("is never taken by another page that uses the same key", async () => {
        // The server had it for a page that didn't show it; the visitor goes on to one that does.
        renderWithProviders(
            <>
                <App />
                <Link to="/notes/7">Note 7</Link>
            </>,
            { store: fromServer("/one-time"), route: "/one-time" }
        );
        await click("link", "Note 7");
        await heading("Note 7 from the browser");
        expect(asked).toEqual(["7"]);
    });

    it("is loaded by the browser when the server could not get it", async () => {
        renderWithProviders(<App />, { route: "/notes/7" });
        await heading("Note 7 from the browser");
        expect(asked).toEqual(["7"]);
    });
});

describe("a record that doesn't exist, opened inside the app", () => {
    it("shows 'Page not found' with its title and the focus on its heading, like a page load does", async () => {
        missing();
        renderWithProviders(<App />, { store: fromServer(), route: "/notes/7" });
        await click("link", "Note 8");
        expect(await heading("404 - Page Not Found")).toHaveFocus();
        expect(document.title).toBe(`Page not found · ${SITE_NAME}`);
    });

    it("lets the visitor go on to another page, and asks again when they come back", async () => {
        missing();
        renderWithProviders(withBack, { route: "/notes/8" });
        await heading("404 - Page Not Found");
        await click("link", "Home");
        expect(await screen.findByText("start page")).toBeInTheDocument();
        expect(document.title).toBe(SITE_NAME);
        await click("button", "Back");
        await waitFor(() => expect(asked).toEqual(["8", "8"]));
        await heading("404 - Page Not Found");
    });

    it("doesn't cover the page beside it, whose address differs only in the query", async () => {
        missing();
        renderWithProviders(withBack, { route: "/notes?id=7" });
        await heading("Note 7 from the browser");
        await click("link", "Query 8");
        expect(await heading("404 - Page Not Found")).toHaveFocus();
        await click("button", "Back");
        expect(await heading("Note 7 from the browser")).toBeInTheDocument();
        expect(document.title).toBe(`Notes · ${SITE_NAME}`);
        await click("link", "Query 8"); // it may exist by now, so it is asked for again
        await waitFor(() => expect(asked.filter((id) => id === "8")).toHaveLength(2));
    });

    it("isn't asked for when the server has found that out already", async () => {
        renderWithProviders(<App />, { store: makeStore({ missingPage: "/notes/8" }), route: "/notes/8" });
        await heading("404 - Page Not Found");
        expect(asked).toEqual([]);
    });

    it("an answer that comes after the visitor has left doesn't touch the page they are on", async () => {
        let answer = () => {};
        const asking = new Promise<void>((started) => {
            server.use(
                http.get(`${API}/notes/8`, async () => {
                    started();
                    await new Promise<void>((resolve) => {
                        answer = resolve;
                    });
                    return apiError(404, "not_found");
                })
            );
        });
        const { store } = renderWithProviders(<App />, { route: "/notes/8" });
        await asking;
        await click("link", "Elsewhere");
        answer();
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(screen.getByText("one-time page")).toBeInTheDocument();
        expect(store.getState().data.missingPage).toBeNull();
    });
});

function Slow({ load }: { load: () => Promise<unknown> }) {
    usePageData("slow", load);
    return <Link to="/other">Leave</Link>;
}

it("a load that can't be stopped and fails after the visitor has left doesn't touch the page they are on", async () => {
    let fail = () => {};
    const load = () =>
        new Promise((_resolve, reject) => {
            fail = () => reject(new JsonApiError(404, []));
        });
    const { store } = renderWithProviders(
        <Routes>
            <Route path="/slow" element={<Slow load={load} />} />
            <Route path="*" element={<p>other page</p>} />
        </Routes>,
        { route: "/slow" }
    );
    await click("link", "Leave");
    await act(async () => fail());
    expect(screen.getByText("other page")).toBeInTheDocument();
    expect(store.getState().data.missingPage).toBeNull();
});

it("a record found missing after the query has changed is missing at the address on screen now", async () => {
    let fail = () => {};
    const load = () =>
        new Promise((_resolve, reject) => {
            fail = () => reject(new JsonApiError(404, []));
        });
    const { store } = renderWithProviders(
        <Routes>
            <Route
                path="/slow"
                element={
                    <>
                        <Slow load={load} />
                        <Link to="/slow?tab=2">Tab 2</Link>
                    </>
                }
            />
        </Routes>,
        { route: "/slow" }
    );
    await click("link", "Tab 2");
    await act(async () => fail());
    expect(store.getState().data.missingPage).toBe("/slow?tab=2");
});

it("any other error stays on the page, which can try again", async () => {
    server.use(http.get(`${API}/notes/7`, () => apiError(403, "forbidden", "This note is not yours."), { once: true }));
    renderWithProviders(<App />, { route: "/notes/7" });
    expect(await screen.findByRole("alert")).toHaveTextContent("This note is not yours.");
    await click("button", "Load again");
    await heading("Note 7 from the browser");
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
});
