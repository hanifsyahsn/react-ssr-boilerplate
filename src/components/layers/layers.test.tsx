import { act, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLayoutEffect, useRef, useState } from "react";
import { createMemoryRouter, Link, Outlet, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmDialog, Dialog, Menu } from ".";

const underneath = vi.fn();
const chosen = vi.fn();

/** Its last button is one that Tab skips. */
const Footer = () => (
    <>
        <button type="button">Save</button>
        <button type="button" tabIndex={-1}>
            Copy
        </button>
    </>
);

/** Every layer the shell can open, over a page with a button of its own; the shell stays while the page changes. */
function Shell() {
    const [dialog, setDialog] = useState(false);
    const [confirm, setConfirm] = useState(false);
    const opener = useRef<HTMLButtonElement>(null);
    return (
        <>
            <Menu label="Account">
                <Link to="/other">Other page</Link>
                <Link to="/">This page</Link>
                <button type="button" onClick={() => setDialog(true)}>
                    Edit
                </button>
                <button type="button" onClick={chosen} disabled>
                    Not now
                </button>
                <p>Just text</p>
            </Menu>
            <button type="button" ref={opener} onClick={() => setDialog(true)}>
                Open dialog
            </button>
            <button type="button" onClick={underneath} onMouseDown={underneath}>
                Underneath
            </button>
            <Dialog open={dialog} onClose={() => setDialog(false)} title="Edit name" footer={<Footer />}>
                <input aria-label="Name" />
                <input type="hidden" />
                <button type="button" onClick={() => setConfirm(true)}>
                    Delete
                </button>
                <Link to="/other">Leave</Link>
            </Dialog>
            <ConfirmDialog
                open={confirm}
                title="Delete it?"
                confirmLabel="Delete for good"
                onConfirm={chosen}
                onCancel={() => setConfirm(false)}
            >
                This can't be undone.
            </ConfirmDialog>
            <Outlet />
        </>
    );
}

function PageWithOpener() {
    const [open, setOpen] = useState(false);
    const opener = useRef<HTMLButtonElement>(null);
    return (
        <>
            <button
                type="button"
                ref={opener}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setOpen(true)}
            >
                Open
            </button>
            <Dialog open={open} onClose={() => setOpen(false)} title="Title" returnFocusRef={opener}>
                Text
            </Dialog>
        </>
    );
}

/** The dialog comes by itself ("Your session ends soon"), not from a click in the menu. */
let appear: () => void = () => {};
function PageWithDialogOverMenu() {
    const [open, setOpen] = useState(false);
    appear = () => setOpen(true);
    return (
        <>
            <Menu label="Account">
                <button type="button">Edit</button>
            </Menu>
            <Dialog open={open} onClose={() => setOpen(false)} title="Over the menu">
                <button type="button" onClick={chosen}>
                    In the dialog
                </button>
            </Dialog>
        </>
    );
}

/** After the dialog closes, something of the page wants the focus as early as it can. */
let reachable: boolean | undefined;
function TakesFocus() {
    const field = useRef<HTMLInputElement>(null);
    useLayoutEffect(() => {
        reachable = field.current?.closest("[inert]") === null;
    }, []);
    return <input ref={field} aria-label="Search" />;
}
function PageThatTakesFocusBack() {
    const [open, setOpen] = useState(true);
    return (
        <>
            <div>{!open && <TakesFocus />}</div>
            <Dialog open={open} onClose={() => setOpen(false)} title="Title">
                Text
            </Dialog>
        </>
    );
}

function setup() {
    const router = createMemoryRouter(
        [
            {
                element: <Shell />,
                children: [
                    { path: "/", element: <h1>First page</h1> },
                    { path: "/other", element: <h1>Second page</h1> },
                ],
            },
        ],
        { initialEntries: ["/other", "/"], initialIndex: 1 }
    );
    render(<RouterProvider router={router} />);
    return { router, user: userEvent.setup() };
}

const button = (name: string) => screen.getByRole("button", { name });
const menuItem = () => screen.queryByRole("button", { name: "Edit" });
const dialog = (name = "Edit name") => screen.queryByRole("dialog", { name });
const backdrop = () => document.querySelector(".layer-backdrop") as HTMLElement;

afterEach(() => {
    underneath.mockClear();
    chosen.mockClear();
});

describe("floating menu (AD-34)", () => {
    it("opens and closes with its button, which says so to a screen reader", async () => {
        const { user } = setup();
        expect(button("Account")).toHaveAttribute("aria-expanded", "false");
        await user.click(button("Account"));
        expect(button("Account")).toHaveAttribute("aria-expanded", "true");
        expect(document.getElementById(button("Account").getAttribute("aria-controls") as string)).toContainElement(
            menuItem()
        );
        await user.click(button("Account"));
        expect(menuItem()).toBeNull();
    });

    it("closes on Esc and puts the focus back on its button", async () => {
        const { user } = setup();
        await user.click(button("Account"));
        await user.tab();
        expect(screen.getByRole("link", { name: "Other page" })).toHaveFocus();
        await user.keyboard("{Escape}");
        expect(menuItem()).toBeNull();
        expect(button("Account")).toHaveFocus();
    });

    it("a tap outside only closes it: what is underneath doesn't run, the next tap does", async () => {
        const { user } = setup();
        await user.click(button("Account"));
        await user.click(button("Underneath"));
        expect(menuItem()).toBeNull();
        expect(underneath).not.toHaveBeenCalled();
        expect(button("Underneath")).not.toHaveFocus();
        await user.click(button("Underneath"));
        expect(underneath).toHaveBeenCalledTimes(2); // mousedown and click
    });

    it("has no backdrop and lets a swipe through, so the page still scrolls under the finger", async () => {
        const { user } = setup();
        await user.click(button("Account"));
        expect(backdrop()).toBeNull();
        for (const type of ["touchStart", "touchMove", "wheel"] as const) {
            const event = createEvent[type](button("Underneath"));
            fireEvent(button("Underneath"), event);
            expect(event.defaultPrevented, type).toBe(false);
        }
        expect(menuItem()).toBeInTheDocument();
        expect(document.documentElement.style.overflow).toBe("");
    });

    describe("on an iPhone, where a tap on plain text sends no click", () => {
        beforeEach(() => vi.useFakeTimers());
        afterEach(() => vi.useRealTimers());
        const tap = (el: HTMLElement, pointerType = "touch") => fireEvent.pointerUp(el, { pointerType });
        const wait = () => act(() => vi.advanceTimersByTime(600));

        it("a tap on it closes the menu", () => {
            setup();
            fireEvent.click(button("Account"));
            tap(screen.getByRole("heading", { name: "First page" }));
            wait();
            expect(menuItem()).toBeNull();
        });

        it("a tap in the menu, a swipe and a mouse don't", () => {
            setup();
            fireEvent.click(button("Account"));
            tap(screen.getByText("Just text"));
            fireEvent.pointerCancel(screen.getByRole("heading", { name: "First page" }), { pointerType: "touch" });
            tap(screen.getByRole("heading", { name: "First page" }), "mouse");
            wait();
            expect(menuItem()).toBeInTheDocument();
        });

        it("that tap doesn't close a menu that was closed and opened again right after it", () => {
            setup();
            fireEvent.click(button("Account"));
            tap(screen.getByRole("heading", { name: "First page" }));
            fireEvent.keyDown(button("Account"), { key: "Escape" });
            fireEvent.click(button("Account"));
            wait();
            expect(menuItem()).toBeInTheDocument();
        });
    });

    it("stays open when text selected in it is let go outside, and nothing outside runs", async () => {
        const { user } = setup();
        await user.click(button("Account"));
        fireEvent.mouseDown(screen.getByText("Just text"));
        fireEvent.click(button("Underneath"), { detail: 1 });
        expect(menuItem()).toBeInTheDocument();
        expect(underneath).not.toHaveBeenCalled();
    });

    it("lets a click from the keyboard or from code through", async () => {
        const { user } = setup();
        await user.click(button("Account"));
        fireEvent.click(button("Underneath"), { detail: 0 });
        expect(underneath).toHaveBeenCalledTimes(1);
    });

    it("closes when an item is chosen, also a link to the page they are on; its text and a disabled item don't", async () => {
        const { user } = setup();
        await user.click(button("Account"));
        await user.click(screen.getByText("Just text"));
        await user.click(button("Not now"));
        expect(menuItem()).toBeInTheDocument();
        await user.click(screen.getByRole("link", { name: "This page" }));
        expect(menuItem()).toBeNull();
        expect(button("Account")).toHaveFocus();
    });

    it("closes when the page changes, by a link or the back button", async () => {
        const { user, router } = setup();
        await user.click(button("Account"));
        await act(() => router.navigate(-1));
        expect(screen.getByRole("heading", { name: "Second page" })).toBeInTheDocument();
        expect(menuItem()).toBeNull();
    });

    it("closes when Tab goes past its last item", async () => {
        const { user } = setup();
        await user.click(button("Account"));
        for (let i = 0; i < 4; i++) await user.tab();
        expect(button("Open dialog")).toHaveFocus();
        expect(menuItem()).toBeNull();
    });
});

describe("dialog (AD-34)", () => {
    it("is a modal dialog named by its title, and takes the focus", async () => {
        const { user } = setup();
        await user.click(button("Open dialog"));
        expect(dialog()).toHaveAttribute("aria-modal", "true");
        expect(dialog()).toHaveFocus();
    });

    it("closes on Esc and puts the focus back on what opened it", async () => {
        const { user } = setup();
        await user.click(button("Open dialog"));
        await user.keyboard("{Escape}");
        expect(dialog()).toBeNull();
        expect(button("Open dialog")).toHaveFocus();
    });

    it("opened from a menu item, gives the focus back to the menu's button", async () => {
        const { user } = setup();
        await user.click(button("Account"));
        await user.click(button("Edit"));
        expect(menuItem()).toBeNull();
        expect(dialog()).toHaveFocus();
        await user.keyboard("{Escape}");
        expect(button("Account")).toHaveFocus();
    });

    it("gives the focus back to the given button in a browser that doesn't focus a clicked button (Safari)", async () => {
        render(<RouterProvider router={createMemoryRouter([{ path: "/", element: <PageWithOpener /> }])} />);
        const user = userEvent.setup();
        await user.click(button("Open"));
        expect(button("Open")).not.toHaveFocus();
        await user.keyboard("{Escape}");
        expect(button("Open")).toHaveFocus();
    });

    it("closes on a tap on its backdrop, which never moves the focus out of it, not on a tap inside", async () => {
        const { user } = setup();
        await user.click(button("Open dialog"));
        await user.click(screen.getByText("Edit name"));
        expect(dialog()).toBeInTheDocument();
        expect(fireEvent.mouseDown(backdrop())).toBe(false); // prevented: the focus stays
        await user.click(backdrop());
        expect(dialog()).toBeNull();
        expect(button("Open dialog")).toHaveFocus();
    });

    it("keeps Tab inside, in both directions", async () => {
        const { user } = setup();
        await user.click(button("Open dialog"));
        await user.tab({ shift: true });
        expect(button("Save")).toHaveFocus();
        await user.tab();
        expect(screen.getByLabelText("Name")).toHaveFocus();
        await user.tab();
        expect(button("Delete")).toHaveFocus();
        await user.tab({ shift: true });
        await user.tab({ shift: true });
        expect(button("Save")).toHaveFocus();
    });

    it("keeps Tab on itself when nothing in it can take the focus", async () => {
        render(
            <RouterProvider
                router={createMemoryRouter([
                    {
                        path: "/",
                        element: (
                            <>
                                <button type="button">Behind</button>
                                <Dialog open onClose={() => {}} title="Only text">
                                    Text
                                </Dialog>
                            </>
                        ),
                    },
                ])}
            />
        );
        const user = userEvent.setup();
        await user.tab();
        await user.tab({ shift: true });
        expect(dialog("Only text")).toHaveFocus();
    });

    it("closes when the page changes", async () => {
        const { user } = setup();
        await user.click(button("Open dialog"));
        await user.click(screen.getByRole("link", { name: "Leave" }));
        expect(screen.getByRole("heading", { name: "Second page" })).toBeInTheDocument();
        expect(dialog()).toBeNull();
        expect(document.documentElement.style.overflow).toBe("");
    });

    it("keeps an Esc for a form popup inside it that uses it itself, and one that ends an input method's word", async () => {
        const { user } = setup();
        await user.click(button("Open dialog"));
        const input = screen.getByLabelText("Name");
        input.addEventListener("keydown", (event) => event.preventDefault(), { once: true });
        fireEvent.keyDown(input, { key: "Escape" });
        fireEvent.keyDown(input, { key: "Escape", isComposing: true });
        expect(dialog()).toBeInTheDocument();
        fireEvent.keyDown(input, { key: "Escape" });
        expect(dialog()).toBeNull();
    });
});

describe("stacked layers (AD-34)", () => {
    async function openBoth() {
        const { user } = setup();
        await user.click(button("Open dialog"));
        await user.click(button("Delete"));
        return user;
    }

    it("one Esc closes only the top one, and the focus goes back into the one below", async () => {
        const user = await openBoth();
        await user.keyboard("{Escape}");
        expect(dialog("Delete it?")).toBeNull();
        expect(dialog()).toBeInTheDocument();
        expect(button("Delete")).toHaveFocus();
        await user.keyboard("{Escape}");
        expect(dialog()).toBeNull();
        expect(button("Open dialog")).toHaveFocus();
    });

    it("the page scrolls again only when the last one is closed, with the styles it had", async () => {
        document.documentElement.style.overflow = "clip";
        document.body.style.paddingRight = "3px";
        vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(window.innerWidth - 15);
        const user = await openBoth();
        const style = () => [document.documentElement.style.overflow, document.body.style.paddingRight];
        expect(style()).toEqual(["hidden", "18px"]); // its own 3 px and the scrollbar's space: nothing jumps sideways
        await user.keyboard("{Escape}");
        expect(style()).toEqual(["hidden", "18px"]);
        await user.keyboard("{Escape}");
        expect(style()).toEqual(["clip", "3px"]);
        document.documentElement.style.overflow = "";
        document.body.style.paddingRight = "";
        vi.restoreAllMocks();
    });

    it("a dialog over an open menu: a tap in the dialog is no tap outside the menu", async () => {
        render(<RouterProvider router={createMemoryRouter([{ path: "/", element: <PageWithDialogOverMenu /> }])} />);
        await userEvent.click(button("Account"));
        button("Account").blur(); // Safari doesn't focus a clicked button, so the menu can't see the focus leave
        act(() => appear());
        expect(menuItem()).toBeInTheDocument();
        fireEvent.mouseDown(button("In the dialog"));
        fireEvent.click(button("In the dialog"), { detail: 1 });
        expect(chosen).toHaveBeenCalledTimes(1);
    });
});

describe("what is behind a dialog (AD-34)", () => {
    const behind = () => screen.getByText("First page");
    const outOfReach = (el: Element) => el.closest("[inert]") !== null;

    it("is out of reach while the dialog is open, the dialog itself never is", async () => {
        const { user } = setup();
        expect(outOfReach(behind())).toBe(false);
        await user.click(button("Open dialog"));
        expect(outOfReach(behind())).toBe(true);
        expect(outOfReach(button("Open dialog"))).toBe(true);
        expect(outOfReach(dialog() as Element)).toBe(false);
        expect(outOfReach(backdrop())).toBe(false); // or a tap beside the dialog would do nothing
        await user.keyboard("{Escape}");
        expect(document.querySelector("[inert]")).toBeNull();
    });

    it("comes back only with the last dialog; the one below a confirm is out of reach too, until it is on top again", async () => {
        const { user } = setup();
        await user.click(button("Open dialog"));
        await user.click(button("Delete"));
        expect(outOfReach(dialog() as Element)).toBe(true);
        expect(outOfReach(dialog("Delete it?") as Element)).toBe(false);
        await user.keyboard("{Escape}");
        expect(outOfReach(dialog() as Element)).toBe(false);
        expect(outOfReach(behind())).toBe(true);
        await user.keyboard("{Escape}");
        expect(outOfReach(behind())).toBe(false);
    });

    it("stays out of reach afterwards when the page itself had wanted that", async () => {
        const own = document.body.appendChild(document.createElement("div"));
        own.setAttribute("inert", "");
        const { user } = setup();
        await user.click(button("Open dialog"));
        await user.keyboard("{Escape}");
        expect(own).toHaveAttribute("inert");
        own.remove();
    });

    it("is in reach again before the page that a link in the dialog opened takes the focus", async () => {
        const router = createMemoryRouter([{ path: "/", element: <PageThatTakesFocusBack /> }]);
        render(<RouterProvider router={router} />);
        await userEvent.keyboard("{Escape}");
        expect(reachable).toBe(true);
    });
});

describe("confirm dialog", () => {
    const props = {
        open: true,
        title: "Delete it?",
        confirmLabel: "Delete for good",
        children: "This can't be undone.",
    };
    const show = (more: Partial<Parameters<typeof ConfirmDialog>[0]> = {}) => {
        const onConfirm = vi.fn();
        const onCancel = vi.fn();
        const element = <ConfirmDialog {...props} onConfirm={onConfirm} onCancel={onCancel} {...more} />;
        render(<RouterProvider router={createMemoryRouter([{ path: "/", element }])} />);
        return { onConfirm, onCancel, user: userEvent.setup() };
    };

    it("starts on Cancel, so a stray Enter does no harm", async () => {
        const { user, onConfirm, onCancel } = show();
        expect(button("Cancel")).toHaveFocus();
        await user.keyboard("{Enter}");
        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(onConfirm).not.toHaveBeenCalled();
    });

    it("confirms only through its own button", async () => {
        const { user, onConfirm, onCancel } = show();
        await user.click(button("Delete for good"));
        expect(onConfirm).toHaveBeenCalledTimes(1);
        expect(onCancel).not.toHaveBeenCalled();
    });

    it("while the action runs, nothing closes it or runs it again, and the focus stays in it", async () => {
        const { user, onConfirm, onCancel } = show({ busy: true });
        await user.click(button("Delete for good"));
        await user.click(button("Cancel"));
        await user.keyboard("{Escape}");
        await user.click(backdrop());
        expect(onConfirm).not.toHaveBeenCalled();
        expect(onCancel).not.toHaveBeenCalled();
        expect(button("Cancel")).toHaveAttribute("aria-disabled", "true");
        expect(dialog("Delete it?")).toContainElement(document.activeElement as HTMLElement);
    });

    it("shows why the action failed and stays open", async () => {
        show({ error: "The server is busy." });
        await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("The server is busy."));
        expect(dialog("Delete it?")).toBeInTheDocument();
    });
});
