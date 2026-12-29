import { type ReactElement, useLayoutEffect, useState } from "react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, waitFor } from "@testing-library/react";
import { LiftLoader, syncTypedValues } from "./LiftLoader";

// AD-11: the server loader goes away only after the tree has committed; what the user did
// before React listened (typing, a tap) is handed over to React.

afterEach(() => {
    document.getElementById("server-loader")?.remove();
    delete window.__earlyTap;
});

function addLoader() {
    const loader = document.createElement("div");
    loader.id = "server-loader";
    document.body.appendChild(loader);
}

/** Records whether the loader is still on the page while the tree renders. */
let presentDuringRender: boolean | undefined;
function Page() {
    presentDuringRender = document.getElementById("server-loader") !== null;
    return <p>page</p>;
}

const onChange = vi.fn();
function Form() {
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [note, setNote] = useState("");
    const [role, setRole] = useState("user");
    const [agree, setAgree] = useState(false);
    const track = (set: (v: string) => void, name: string) => (e: { target: { value: string } }) => {
        onChange(name, e.target.value);
        set(e.target.value);
    };
    return (
        <form>
            <input aria-label="email" type="email" value={email} onChange={track(setEmail, "email")} />
            <input aria-label="password" type="password" value={password} onChange={track(setPassword, "password")} />
            <textarea aria-label="note" value={note} onChange={track(setNote, "note")} />
            <select aria-label="role" value={role} onChange={track(setRole, "role")}>
                <option value="user">User</option>
                <option value="admin">Admin</option>
            </select>
            <input aria-label="agree" type="checkbox" checked={agree} onChange={() => setAgree(!agree)} />
            <input type="hidden" name="csrf" value="server" readOnly />
            <p data-testid="state">{`${email}|${password}|${note}|${role}|${agree}`}</p>
        </form>
    );
}

/**
 * The real order: server HTML on the page, the user types into it (plain DOM, no React
 * yet), then React hydrates it. Returns the container (id "root", like the app's).
 */
async function serverHtmlTypedThenHydrated(ui: ReactElement, typeIntoDom: (root: HTMLElement) => void) {
    const root = document.createElement("div");
    root.id = "root";
    root.innerHTML = renderToString(ui);
    document.body.appendChild(root);
    typeIntoDom(root);
    await act(async () => {
        hydrateRoot(root, ui);
    });
    return root;
}

const field = (root: HTMLElement, label: string) =>
    root.querySelector(`[aria-label="${label}"]`) as HTMLInputElement & HTMLTextAreaElement & HTMLSelectElement;

afterEach(() => {
    document.getElementById("root")?.remove();
    onChange.mockClear();
});

/** Selects whose server HTML marks no option `selected`: the browser shows the first usable one. */
function Filters() {
    const [status, setStatus] = useState(""); // matches no option
    return (
        <form>
            <select aria-label="sort" onChange={(e) => onChange("sort", e.target.value)}>
                <option value="new">Newest</option>
                <option value="old">Oldest</option>
            </select>
            <select
                aria-label="status"
                value={status}
                onChange={(e) => {
                    onChange("status", e.target.value);
                    setStatus(e.target.value);
                }}
            >
                <option value="open">Open</option>
                <option value="closed">Closed</option>
            </select>
            <select aria-label="team" onChange={(e) => onChange("team", e.target.value)}>
                <option value="" disabled>
                    Pick one
                </option>
                <option value="a">A</option>
                <option value="b">B</option>
            </select>
            <select aria-label="pick" size={3} onChange={(e) => onChange("pick", e.target.value)}>
                <option value="1">One</option>
                <option value="2">Two</option>
            </select>
            <select
                aria-label="tags"
                multiple
                onChange={(e) => onChange("tags", Array.from(e.target.selectedOptions, (o) => o.value).join(","))}
            >
                <option value="x">X</option>
                <option value="y">Y</option>
            </select>
        </form>
    );
}

/** What the replayed Log in tap sent: React's state at that moment. */
const submitted: string[] = [];
function Login() {
    const [email, setEmail] = useState("");
    return (
        <>
            <input aria-label="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <button type="button" onClick={() => submitted.push(email)}>
                Log in
            </button>
            <LiftLoader />
        </>
    );
}

/** Taps the button in the first moment after React's commit. */
function TapAtOnce() {
    useLayoutEffect(() => queueMicrotask(() => document.querySelector<HTMLButtonElement>("#root button")?.click()), []);
    return null;
}

describe("LiftLoader", () => {
    it("keeps the loader while the tree renders and removes it once the tree has committed", () => {
        addLoader();
        presentDuringRender = undefined;

        render(
            <>
                <Page />
                <LiftLoader />
            </>
        );

        expect(presentDuringRender).toBe(true);
        expect(document.getElementById("server-loader")).toBeNull();
    });

    it("replays a button tapped before React listened, once", async () => {
        const button = document.createElement("button");
        const onClick = vi.fn();
        button.addEventListener("click", onClick);
        document.body.appendChild(button);
        window.__earlyTap = button;

        render(<LiftLoader />);

        expect(window.__earlyTap).toBeUndefined();
        await waitFor(() => expect(onClick).toHaveBeenCalledTimes(1));
        await new Promise((r) => setTimeout(r, 20));
        expect(onClick).toHaveBeenCalledTimes(1);
        button.remove();
    });

    it("replays the tap only after the typed values reached React, so a replayed submit sends them", async () => {
        submitted.length = 0;
        await serverHtmlTypedThenHydrated(<Login />, (root) => {
            field(root, "email").value = "demo@example.com";
            window.__earlyTap = root.querySelector("button") as HTMLButtonElement;
        });

        await waitFor(() => expect(submitted).toEqual(["demo@example.com"]));
    });

    it("sends what was typed when the tap lands right after the page is ready, before the other effects ran", async () => {
        submitted.length = 0;
        const ui = (
            <>
                <Login />
                <TapAtOnce />
            </>
        );
        const root = document.createElement("div");
        root.id = "root";
        root.innerHTML = renderToString(ui);
        document.body.appendChild(root);
        field(root, "email").value = "demo@example.com";
        // Without act(), which would run every effect at once and hide that moment.
        const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
        flags.IS_REACT_ACT_ENVIRONMENT = false;
        try {
            hydrateRoot(root, ui);
            await vi.waitFor(() => expect(submitted).toHaveLength(1));
        } finally {
            flags.IS_REACT_ACT_ENVIRONMENT = true;
        }
        expect(submitted).toEqual(["demo@example.com"]);
    });

    it("does not replay a tap on a button that is no longer on the page", async () => {
        const button = document.createElement("button");
        const onClick = vi.fn();
        button.addEventListener("click", onClick);
        window.__earlyTap = button; // never attached, like a button React replaced

        render(<LiftLoader />);
        await new Promise((r) => setTimeout(r, 20));

        expect(onClick).not.toHaveBeenCalled();
        expect(window.__earlyTap).toBeUndefined();
    });

    it("renders nothing and copes with a page that has no loader and no #root", () => {
        const { container } = render(<LiftLoader />);
        expect(container).toBeEmptyDOMElement();
    });
});

describe("syncTypedValues (text typed before React listened)", () => {
    const state = (root: HTMLElement) => root.querySelector('[data-testid="state"]')?.textContent;

    it("without it, hydrated fields show the typed text while React's state stays empty (the bug)", async () => {
        const root = await serverHtmlTypedThenHydrated(<Form />, (r) => {
            field(r, "email").value = "demo@example.com";
        });
        expect(field(root, "email").value).toBe("demo@example.com");
        expect(state(root)).toBe("|||user|false");
    });

    it("hands typed text, a password, a textarea and a changed select over to React's state", async () => {
        const root = await serverHtmlTypedThenHydrated(<Form />, (r) => {
            field(r, "email").value = "demo@example.com";
            field(r, "password").value = "password123";
            field(r, "note").value = "hello";
            field(r, "role").value = "admin";
        });

        let count = 0;
        await act(async () => {
            count = syncTypedValues(root);
        });

        expect(count).toBe(4);
        expect(state(root)).toBe("demo@example.com|password123|hello|admin|false");
        expect(field(root, "email").value).toBe("demo@example.com");
    });

    it("leaves untouched fields alone: no onChange, nothing counted", async () => {
        const root = await serverHtmlTypedThenHydrated(<Form />, () => {});
        let count = -1;
        await act(async () => {
            count = syncTypedValues(root);
        });
        expect(count).toBe(0);
        expect(onChange).not.toHaveBeenCalled();
    });

    it("hands over only the fields that changed", async () => {
        const root = await serverHtmlTypedThenHydrated(<Form />, (r) => {
            field(r, "password").value = "pw";
        });
        await act(async () => {
            syncTypedValues(root);
        });
        expect(onChange.mock.calls).toEqual([["password", "pw"]]);
    });

    it("leaves the caret where the visitor is typing, and doesn't move the focus to another field", async () => {
        const root = await serverHtmlTypedThenHydrated(<Form />, (r) => {
            field(r, "note").value = "hello";
            field(r, "password").value = "password123";
            field(r, "password").focus();
            field(r, "password").setSelectionRange(4, 6, "backward");
        });
        const elsewhere = vi.spyOn(field(root, "note"), "setSelectionRange");
        await act(async () => {
            syncTypedValues(root);
        });
        expect(state(root)).toBe("|password123|hello|user|false");
        expect(field(root, "password")).toHaveFocus();
        const { selectionStart, selectionEnd, selectionDirection } = field(root, "password");
        expect([selectionStart, selectionEnd, selectionDirection]).toEqual([4, 6, "backward"]);
        expect(elsewhere).not.toHaveBeenCalled();
    });

    it("hands over an email while the visitor is in that field (a browser gives no caret for it)", async () => {
        const root = await serverHtmlTypedThenHydrated(<Form />, (r) => {
            field(r, "email").value = "demo@example.com";
            field(r, "email").focus();
        });
        await act(async () => {
            syncTypedValues(root);
        });
        expect(state(root)).toBe("demo@example.com|||user|false");
        expect(field(root, "email")).toHaveFocus();
    });

    it("leaves checkboxes and hidden inputs alone (not typed text)", async () => {
        const root = await serverHtmlTypedThenHydrated(<Form />, (r) => {
            field(r, "agree").checked = true;
            (r.querySelector('input[type="hidden"]') as HTMLInputElement).value = "changed";
        });
        let count = -1;
        await act(async () => {
            count = syncTypedValues(root);
        });
        expect(count).toBe(0);
        expect(onChange).not.toHaveBeenCalled();
    });

    it("leaves an untouched select alone when the server marked no option selected (the browser picked the first usable one)", async () => {
        const root = await serverHtmlTypedThenHydrated(<Filters />, () => {});
        expect(field(root, "sort").value).toBe("new");
        expect(field(root, "team").value).toBe("a"); // the disabled placeholder is skipped
        expect(field(root, "pick").selectedIndex).toBe(-1); // a list box selects nothing by itself
        let count = -1;
        await act(async () => {
            count = syncTypedValues(root);
        });
        expect(count).toBe(0);
        expect(onChange).not.toHaveBeenCalled();
    });

    it("leaves an untouched select alone when the server marked two options selected (the browser shows the last one)", () => {
        const root = document.createElement("div");
        root.innerHTML = `<select aria-label="role">
            <option value="a" selected>A</option><option value="b" selected>B</option><option value="c">C</option>
        </select>`;
        expect(field(root, "role").value).toBe("b");
        expect(syncTypedValues(root)).toBe(0);
    });

    it("leaves an untouched select alone when its first options sit in a disabled group (the browser skips them)", () => {
        const root = document.createElement("div");
        root.innerHTML = `<select aria-label="role">
            <optgroup label="Old" disabled><option value="a">A</option></optgroup><option value="b">B</option>
        </select>`;
        field(root, "role").value = "b"; // what a browser shows (jsdom doesn't skip the group by itself)
        expect(syncTypedValues(root)).toBe(0);
    });

    it("still hands over a choice made in such a select before React listened", async () => {
        const root = await serverHtmlTypedThenHydrated(<Filters />, (r) => {
            field(r, "sort").value = "old";
            field(r, "team").value = "b";
            for (const option of field(r, "tags").options) option.selected = true; // both, in a multiple select
        });
        let count = -1;
        await act(async () => {
            count = syncTypedValues(root);
        });
        expect(count).toBe(3);
        expect(onChange.mock.calls).toEqual([
            ["sort", "old"],
            ["team", "b"],
            ["tags", "x,y"],
        ]);
    });
});
