import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BrowserRouter, Link, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "../components/error-screen";
import { ERROR_TITLE } from "../components/error-screen/errorText";
import type { PageComponent } from "../types/routing";
import { lazyPage, loadPage } from "./lazyPage";

const Page: PageComponent = () => <h1>The page</h1>;
const GONE = new Error("Loading chunk page-x failed");

/** A file whose answer the test gives: `answers[0]` is the first request for it. */
function heldFile() {
    const answers: { arrive: () => void; fail: () => void }[] = [];
    const load = vi.fn(
        () =>
            new Promise<{ default: PageComponent }>((resolve, reject) => {
                answers.push({ arrive: () => resolve({ default: Page }), fail: () => reject(GONE) });
            })
    );
    return { load, answers };
}

/** The app in small: a start page, the page under test at /x and one more page with a field. */
function App({ X }: { X: PageComponent }) {
    return (
        <BrowserRouter>
            <Link to="/">Start</Link>
            <Link to="/x">To the page</Link>
            <Link to="/other">Other</Link>
            <ErrorBoundary>
                <Routes>
                    <Route path="/" element={<h1>Start page</h1>} />
                    <Route path="/x" element={<X />} />
                    <Route path="/other" element={<input aria-label="Email" />} />
                </Routes>
            </ErrorBoundary>
        </BrowserRouter>
    );
}

/** An awaited `act`: user-event's own isn't, and React then never comes back to a page that waits for its file. */
const click = (name: string) => act(async () => screen.getByRole("link", { name }).click());

describe("a page whose code is a file of its own", () => {
    // The page's first script gives it (tested in boot.test.ts); true: the page is being loaded again.
    const reloadOnce = vi.fn(() => true);
    beforeEach(() => {
        window.history.replaceState(null, "", "/");
        window.__reloadOnce = reloadOnce;
        window.dispatchEvent(new Event("pageshow")); // a fresh page: nobody is leaving it
        vi.spyOn(console, "error").mockImplementation(() => {});
    });
    afterEach(() => {
        reloadOnce.mockReset().mockReturnValue(true);
        delete window.__reloadOnce;
        vi.restoreAllMocks();
    });

    it("shows at once when its code is loaded already, as on the server and while hydrating", async () => {
        const X = lazyPage("x", async () => ({ default: Page }));
        await X.preload();
        window.history.replaceState(null, "", "/x");
        render(<App X={X} />);
        expect(screen.getByRole("heading", { name: "The page" })).toBeInTheDocument();
    });

    it("loads its code on the way to it, once, and the old page stays until it is here", async () => {
        const { load, answers } = heldFile();
        const X = lazyPage("x", load);
        render(<App X={X} />);
        void X.preload(); // the pointer on the link
        await click("To the page");
        expect(screen.getByRole("heading", { name: "Start page" })).toBeInTheDocument();
        await act(async () => answers[0].arrive());
        expect(await screen.findByRole("heading", { name: "The page" })).toBeInTheDocument();
        await X.preload();
        expect(load).toHaveBeenCalledTimes(1);
    });

    it("loads the site again when its file is gone, after a newer version was deployed, and shows no error meanwhile", async () => {
        render(<App X={lazyPage("x", () => Promise.reject(GONE))} />);
        await click("To the page");
        expect(reloadOnce).toHaveBeenCalledTimes(1);
        expect(screen.getByRole("heading", { name: "Start page" })).toBeInTheDocument();
    });

    it("shows the error screen when that was tried already", async () => {
        reloadOnce.mockReturnValue(false);
        render(<App X={lazyPage("x", () => Promise.reject(GONE))} />);
        await click("To the page");
        expect(await screen.findByText(ERROR_TITLE)).toBeInTheDocument();
    });

    it("shows the error screen instead of leaving the app when the browser is offline, and the page on the next try", async () => {
        const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
        const load = vi.fn().mockRejectedValueOnce(GONE).mockResolvedValue({ default: Page });
        render(<App X={lazyPage("x", load)} />);
        await click("To the page");
        expect(await screen.findByText(ERROR_TITLE)).toBeInTheDocument();
        expect(reloadOnce).not.toHaveBeenCalled();
        online.mockReturnValue(true);
        await click("Start");
        await click("To the page");
        expect(await screen.findByRole("heading", { name: "The page" })).toBeInTheDocument();
        expect(load).toHaveBeenCalledTimes(2);
    });

    it("doesn't touch the page the visitor went to instead, when the one they left behind fails to load", async () => {
        const { load, answers } = heldFile();
        render(<App X={lazyPage("x", load)} />);
        await click("To the page");
        await click("Other");
        await userEvent.type(screen.getByLabelText("Email"), "someone@example.com");
        await act(async () => answers[0].fail());
        expect(reloadOnce).not.toHaveBeenCalled();
        expect(screen.getByLabelText("Email")).toHaveValue("someone@example.com");
        // The failure is not kept: going there again asks again.
        await click("To the page");
        await act(async () => answers[1].arrive());
        expect(await screen.findByRole("heading", { name: "The page" })).toBeInTheDocument();
    });

    it("asks for the file again when the back button returns to a page that failed", async () => {
        vi.spyOn(navigator, "onLine", "get").mockReturnValueOnce(false);
        const load = vi.fn().mockRejectedValueOnce(GONE).mockResolvedValue({ default: Page });
        render(<App X={lazyPage("x", load)} />);
        await click("To the page");
        expect(await screen.findByText(ERROR_TITLE)).toBeInTheDocument();
        await click("Other");
        await act(async () => {
            const back = new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true }));
            window.history.back();
            await back;
        });
        expect(await screen.findByRole("heading", { name: "The page" })).toBeInTheDocument();
    });

    it("reloads without an error in between when the link was clicked twice", async () => {
        reloadOnce.mockReturnValueOnce(true).mockReturnValue(false); // as the real one: once
        const { load, answers } = heldFile();
        render(<App X={lazyPage("x", load)} />);
        await click("To the page");
        await click("To the page");
        await act(async () => answers[0].fail());
        expect(reloadOnce).toHaveBeenCalledTimes(1);
        expect(screen.getByRole("heading", { name: "Start page" })).toBeInTheDocument();
    });

    it("shows no error when the link is clicked again while the site is already loading again", async () => {
        reloadOnce.mockReturnValueOnce(true).mockReturnValue(false);
        render(<App X={lazyPage("x", () => Promise.reject(GONE))} />);
        await click("To the page");
        await click("To the page");
        expect(reloadOnce).toHaveBeenCalledTimes(1);
        expect(screen.queryByText(ERROR_TITLE)).not.toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "Start page" })).toBeInTheDocument();
    });

    it("shows the error screen when that reload never came, so the link isn't dead", async () => {
        reloadOnce.mockReturnValueOnce(true).mockReturnValue(false);
        const now = vi.spyOn(Date, "now");
        render(<App X={lazyPage("x", () => Promise.reject(GONE))} />);
        await click("To the page");
        now.mockReturnValue(Date.now() + 11_000); // the visitor pressed the browser's Stop button
        await click("To the page");
        expect(await screen.findByText(ERROR_TITLE)).toBeInTheDocument();
    });

    it("does nothing when the browser dropped the file because the visitor is leaving", async () => {
        const { load, answers } = heldFile();
        render(<App X={lazyPage("x", load)} />);
        await click("To the page");
        window.dispatchEvent(new Event("beforeunload"));
        await act(async () => answers[0].fail());
        expect(reloadOnce).not.toHaveBeenCalled();
        expect(screen.getByRole("heading", { name: "Start page" })).toBeInTheDocument();
        // They stayed after all (a download, "stay on this page"): the link still works.
        await click("Other");
        await click("To the page");
        await act(async () => answers[1].arrive());
        expect(await screen.findByRole("heading", { name: "The page" })).toBeInTheDocument();
    });

    /** The pointer asks for the file, the visitor leaves, the browser drops it; only then does the click ask again. */
    async function clickWhileLeaving() {
        const { load, answers } = heldFile();
        const X = lazyPage("x", load);
        render(<App X={X} />);
        void X.preload();
        window.dispatchEvent(new Event("beforeunload"));
        await act(async () => answers[0].fail());
        return async () => {
            await click("To the page");
            await act(async () => answers[1].fail());
        };
    }

    it("doesn't pull a leaving visitor back when the file is asked for once more after the browser dropped it", async () => {
        const askAgain = await clickWhileLeaving();
        await askAgain();
        expect(reloadOnce).not.toHaveBeenCalled();
        expect(screen.queryByText(ERROR_TITLE)).not.toBeInTheDocument();
    });

    it("still notices that the visitor leaves when another page's file, asked for at the same time, is here already", async () => {
        const other = heldFile();
        const { load, answers } = heldFile();
        render(<App X={lazyPage("x", load)} />);
        const ahead = lazyPage("other", other.load).preload(); // the pointer crossed another link
        await click("To the page");
        other.answers[0].arrive();
        await ahead;
        window.dispatchEvent(new Event("beforeunload"));
        await act(async () => answers[0].fail());
        expect(reloadOnce).not.toHaveBeenCalled();
    });

    it.each([
        ["the next page never came", () => vi.spyOn(Date, "now").mockReturnValue(Date.now() + 11_000)],
        ["the back button brought them back", () => window.dispatchEvent(new Event("pageshow"))],
    ])("loads the site again for a missing file when the visitor is still here: %s", async (_why, stay) => {
        const askAgain = await clickWhileLeaving();
        stay();
        await askAgain();
        expect(reloadOnce).toHaveBeenCalledTimes(1);
    });

    it("listens for leaving only while a file is on its way, so the browser can keep the page for the back button", async () => {
        const added = vi.spyOn(window, "addEventListener");
        const removed = vi.spyOn(window, "removeEventListener");
        const count = (spy: typeof added | typeof removed) =>
            spy.mock.calls.filter(([type]) => type === "beforeunload").length;
        const { load, answers } = heldFile();
        const loaded = lazyPage("x", load).preload();
        expect([count(added), count(removed)]).toEqual([1, 0]);
        answers[0].arrive();
        await loaded;
        expect([count(added), count(removed)]).toEqual([1, 1]);
    });

    it("never reloads for a page that was only loaded ahead, and asks again when it is needed", async () => {
        const load = vi.fn().mockRejectedValueOnce(GONE).mockResolvedValue({ default: Page });
        const X = lazyPage("x", load);
        render(<App X={X} />);
        await expect(X.preload()).rejects.toBe(GONE);
        expect(reloadOnce).not.toHaveBeenCalled();
        await click("To the page");
        expect(await screen.findByRole("heading", { name: "The page" })).toBeInTheDocument();
    });

    it("gives the page itself with its fetchData, also for a page that is part of the bundle", async () => {
        const WithData: PageComponent = Object.assign(() => null, { fetchData: async () => {} });
        const X = lazyPage("x", async () => ({ default: WithData }));
        expect(await loadPage({ path: "/x", component: X })).toBe(WithData);
        expect(await loadPage({ path: "/x", component: WithData })).toBe(WithData);
        expect(await loadPage(undefined)).toBeUndefined();
    });
});
