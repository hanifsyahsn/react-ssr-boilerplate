import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useRef } from "react";
import { createPortal } from "react-dom";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Dialog } from "../components/layers";
import { Loading, useLoading } from "../components/loading";
import { useDismissLayer } from "./useDismissLayer";
import { focusInReach, useInertBehind } from "./useInertBehind";

// AD-34: what is behind the top layer is out of reach, and a wish for the focus there is kept until it is gone.

const onClose = vi.fn();
let setLoading: (loading: boolean) => void = () => {};

function LoadingSwitch() {
    setLoading = useLoading()?.setLoading ?? setLoading;
    return null;
}

/** The app's page with what may be on it: a dialog, something that comes later, a list that a field puts in <body>. */
function Page({ dialog, later, list }: { dialog?: boolean; later?: boolean; list?: boolean }) {
    return (
        <Loading>
            <LoadingSwitch />
            <main>
                <button type="button">On the page</button>
                <input aria-label="Field" />
                {dialog && (
                    <Dialog open title="Dialog" onClose={onClose}>
                        <input aria-label="In the dialog" />
                    </Dialog>
                )}
            </main>
            {later && <aside>Came later</aside>}
            {list && createPortal(<ul aria-label="Choices" />, document.body)}
        </Loading>
    );
}

const show = (page: ReactNode) => {
    const wrap = (ui: ReactNode) => <MemoryRouter>{ui}</MemoryRouter>;
    const { rerender } = render(wrap(page));
    return (next: ReactNode) => rerender(wrap(next));
};
const outOfReach = (el: Element) => el.closest("[inert]") !== null;
const onPage = () => screen.getByText("On the page");
const dialog = () => screen.getByRole("dialog");
const overlay = () => screen.getByRole("status");

afterEach(() => {
    act(() => setLoading(false));
    onClose.mockClear();
});

describe("the top layer", () => {
    it("is the loading overlay, also for a dialog that opens under it, which gets the focus when it is gone", () => {
        const update = show(<Page />);
        act(() => onPage().focus());
        act(() => setLoading(true));
        expect(document.body).toHaveFocus();
        update(<Page dialog />);
        expect(outOfReach(overlay())).toBe(false);
        expect(outOfReach(dialog())).toBe(true);
        expect(document.body).toHaveFocus();
        act(() => setLoading(false));
        expect(outOfReach(dialog())).toBe(false);
        expect(outOfReach(onPage())).toBe(true);
        expect(dialog()).toHaveFocus();
    });

    it("keeps out of reach what the page adds behind it later on", async () => {
        const update = show(<Page dialog />);
        update(<Page dialog later />);
        await waitFor(() => expect(outOfReach(screen.getByText("Came later"))).toBe(true));
        update(<Page later />);
        expect(document.querySelector("[inert]")).toBeNull();
    });

    it("leaves in reach a list that a field in it puts into <body>, whatever else changes", async () => {
        const update = show(<Page dialog />);
        update(<Page dialog list />);
        update(<Page dialog list later />);
        await waitFor(() => expect(outOfReach(screen.getByText("Came later"))).toBe(true));
        expect(outOfReach(screen.getByRole("list", { name: "Choices" }))).toBe(false);
    });
});

describe("a wish for the focus behind a layer", () => {
    it("is kept until the layer is gone; the last one wins over where the focus was before", () => {
        show(<Page />);
        act(() => onPage().focus());
        act(() => setLoading(true));
        focusInReach(onPage());
        focusInReach(screen.getByLabelText("Field"));
        expect(document.body).toHaveFocus();
        act(() => setLoading(false));
        expect(screen.getByLabelText("Field")).toHaveFocus();
    });

    it("waits for the last layer over it, and is dropped when something else has the focus by then", () => {
        const update = show(<Page dialog />);
        act(() => setLoading(true));
        focusInReach(screen.getByLabelText("Field"));
        act(() => setLoading(false));
        expect(screen.getByLabelText("Field")).not.toHaveFocus();
        const elsewhere = document.body.appendChild(document.createElement("button"));
        elsewhere.focus();
        update(<Page />);
        expect(elsewhere).toHaveFocus();
        elsewhere.remove();
    });

    it("of a dialog that opens together with the overlay counts, not where the focus was before", () => {
        const update = show(<Page />);
        act(() => onPage().focus());
        act(() => {
            setLoading(true);
            update(<Page dialog />);
        });
        act(() => setLoading(false));
        expect(dialog()).toHaveFocus();
    });

    it("isn't lost when a dialog that nothing had opened goes meanwhile", () => {
        const update = show(<Page dialog />);
        act(() => setLoading(true));
        focusInReach(screen.getByLabelText("Field"));
        update(<Page />);
        act(() => setLoading(false));
        expect(screen.getByLabelText("Field")).toHaveFocus();
    });

    it("on a part that the page itself keeps out of reach is no wish: it doesn't come true under a later layer", () => {
        show(<Page />);
        const own = document.body.appendChild(document.createElement("div"));
        own.setAttribute("inert", "");
        const inside = own.appendChild(document.createElement("button"));
        focusInReach(inside);
        inside.blur();
        own.removeAttribute("inert");
        act(() => setLoading(true));
        act(() => setLoading(false));
        expect(inside).not.toHaveFocus();
        own.remove();
    });

    it("is forgotten when its element is gone", () => {
        const update = show(<Page dialog />);
        act(() => setLoading(true));
        focusInReach(screen.getByLabelText("In the dialog"));
        update(<Page />);
        act(() => setLoading(false));
        expect(document.body).toHaveFocus();
    });

    it("Esc gives the focus back to the button of an app's own layer, such as a sidebar", async () => {
        const update = show(<Sidebar open />);
        await userEvent.keyboard("{Escape}");
        expect(onClose).toHaveBeenCalledOnce();
        expect(document.body).toHaveFocus(); // asked for while the sidebar is still there, where a browser ignores it
        update(<Sidebar open={false} />);
        expect(screen.getByRole("button", { name: "Menu" })).toHaveFocus();
    });
});

function Sidebar({ open }: { open: boolean }) {
    const opener = useRef<HTMLButtonElement>(null);
    useDismissLayer({ open, close: onClose, returnFocusRef: opener });
    return (
        <>
            <button type="button" ref={opener}>
                Menu
            </button>
            {open && <SidebarPanel />}
        </>
    );
}

function SidebarPanel() {
    const panel = useRef<HTMLElement>(null);
    useInertBehind(panel);
    return <nav ref={panel}>Links</nav>;
}
