import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useRef, useState } from "react";
import { Link, Route, Routes, useNavigate } from "react-router";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../pages/App";
import { useLoading } from "../loading";
import { SITE_NAME } from "../../pageTitle";
import { loadAllPages } from "../../test/pages";
import { renderWithProviders } from "../../test/render";
import { Dialog } from "../layers";
import { MAIN_ID, PageChange } from "./index";

beforeAll(loadAllPages);
beforeEach(() => {
    vi.mocked(window.scrollTo).mockClear();
    document.title = "title from the server";
});

let setLoading: (loading: boolean) => void = () => {};
function LoadingSwitch() {
    setLoading = useLoading()?.setLoading ?? setLoading;
    return null;
}

/** The browser's own back button. */
function Back() {
    const navigate = useNavigate();
    return (
        <button type="button" onClick={() => navigate(-1)}>
            Back
        </button>
    );
}

const click = (role: string, name: string) => userEvent.click(screen.getByRole(role, { name }));

describe("going to another page inside the app", () => {
    it("gives the tab the new page's title and puts the focus on its heading, at the top of the page", async () => {
        renderWithProviders(<App />);
        await click("link", "Login");
        const heading = await screen.findByRole("heading", { level: 1, name: "Login" });
        expect(heading).toHaveFocus();
        expect(document.title).toBe(`Login · ${SITE_NAME}`);
        expect(window.scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
    });

    it("does nothing on the page that was loaded first: its title came from the server, the focus is the visitor's", () => {
        renderWithProviders(<App />, { route: "/auth/login" });
        expect(document.title).toBe("title from the server");
        expect(document.body).toHaveFocus();
        expect(window.scrollTo).not.toHaveBeenCalled();
    });

    it("leaves the scroll position to the browser on the way back, but not the title and the focus", async () => {
        renderWithProviders(
            <>
                <App />
                <Back />
            </>
        );
        await click("link", "Login");
        expect(await screen.findByRole("heading", { level: 1, name: "Login" })).toHaveFocus();
        await click("button", "Back");
        expect(await screen.findByRole("heading", { level: 1, name: "Home" })).toHaveFocus();
        expect(document.title).toBe(SITE_NAME);
        expect(window.scrollTo).toHaveBeenCalledTimes(1);
    });

    it("moves on to the login page's heading when the page asked for needs a login", async () => {
        renderWithProviders(
            <>
                <App />
                <Link to="/account/devices">Devices</Link>
            </>
        );
        await click("link", "Devices");
        expect(await screen.findByRole("heading", { level: 1, name: "Login" })).toHaveFocus();
        expect(document.title).toBe(`Login · ${SITE_NAME}`);
    });

    it("moves on from <main> too, where the skip link or a page without a heading had left the focus", async () => {
        renderWithProviders(<App />);
        screen.getByRole("main").focus();
        act(() => screen.getByRole("link", { name: "Login" }).click());
        expect(await screen.findByRole("heading", { level: 1, name: "Login" })).toHaveFocus();
    });

    it("puts the focus on the heading also when the page changed under the loading overlay", async () => {
        renderWithProviders(
            <>
                <App />
                <LoadingSwitch />
            </>
        );
        const link = screen.getByRole("link", { name: "Login" });
        act(() => setLoading(true));
        act(() => link.click());
        const heading = await screen.findByRole("heading", { level: 1, name: "Login" });
        expect(heading).not.toHaveFocus();
        act(() => setLoading(false));
        expect(heading).toHaveFocus();
    });

    it("says so when the page doesn't exist", async () => {
        renderWithProviders(
            <>
                <App />
                <Link to="/gone">Old link</Link>
            </>
        );
        await click("link", "Old link");
        await waitFor(() => expect(document.title).toBe(`Page not found · ${SITE_NAME}`));
    });

    it("marks the current page in the navigation", async () => {
        renderWithProviders(<App />);
        expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
        await click("link", "Login");
        await waitFor(() =>
            expect(screen.getByRole("link", { name: "Login" })).toHaveAttribute("aria-current", "page")
        );
        expect(screen.getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
    });
});

function Field() {
    const field = useRef<HTMLInputElement>(null);
    useEffect(() => field.current?.focus(), []);
    return <input aria-label="Search" ref={field} />;
}
function Shell() {
    return (
        <>
            <Link to="/plain">Plain</Link>
            <Link to="/field">Field</Link>
            <Link to="/?tab=2">Second tab</Link>
            <Link to="/plain#part">Part</Link>
            <main id={MAIN_ID} tabIndex={-1}>
                <Routes>
                    <Route path="/" element={<h1>Start</h1>} />
                    <Route path="/plain" element={<p>no heading here</p>} />
                    <Route path="/field" element={<Field />} />
                </Routes>
            </main>
            <PageChange />
        </>
    );
}

function WithDialog() {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button type="button" onClick={() => setOpen(true)}>
                Open dialog
            </button>
            <Dialog open={open} onClose={() => setOpen(false)} title="A dialog">
                <Link to="/plain">Go on</Link>
            </Dialog>
        </>
    );
}

describe("pages that need something else", () => {
    it("a page without a heading gets the focus itself", async () => {
        renderWithProviders(<Shell />);
        await click("link", "Plain");
        expect(screen.getByRole("main")).toHaveFocus();
    });

    it("a page that puts the focus in a field keeps it there", async () => {
        renderWithProviders(<Shell />);
        await click("link", "Field");
        expect(screen.getByRole("textbox", { name: "Search" })).toHaveFocus();
    });

    it("a page opened from a dialog gets the focus, not the button that had opened the dialog", async () => {
        renderWithProviders(
            <>
                <WithDialog />
                <Shell />
            </>
        );
        await click("button", "Open dialog");
        await click("link", "Go on");
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
        expect(screen.getByRole("main")).toHaveFocus();
    });

    it("another query is the same page: nothing moves", async () => {
        renderWithProviders(<Shell />);
        await click("link", "Second tab");
        expect(screen.getByRole("link", { name: "Second tab" })).toHaveFocus();
        expect(document.title).toBe("title from the server");
        expect(window.scrollTo).not.toHaveBeenCalled();
    });

    it("a link to a part of a page doesn't jump to its top", async () => {
        renderWithProviders(<Shell />);
        await click("link", "Part");
        expect(screen.getByRole("main")).toHaveFocus();
        expect(window.scrollTo).not.toHaveBeenCalled();
    });
});

describe("the skip link", () => {
    it("is the first stop of the Tab key and leads past the navigation, without changing the address", async () => {
        const { location } = renderWithProviders(<App />, { route: "/auth/login" });
        const user = userEvent.setup();
        await user.tab();
        expect(screen.getByRole("link", { name: "Skip to content" })).toHaveFocus();
        await user.keyboard("{Enter}");
        expect(screen.getByRole("main")).toHaveFocus();
        await user.tab();
        expect(screen.getByLabelText("Email")).toHaveFocus();
        expect(location()).toBe("/auth/login");
        expect(window.location.hash).toBe("");
    });
});
