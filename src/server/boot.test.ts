import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
    BUNDLE_RETRY_SCRIPT,
    BUNDLE_SCRIPT_CLASS,
    EARLY_INPUT_SCRIPT,
    LOADER_CSS,
    LOADER_FADE_AFTER_S,
    LOADER_HTML,
} from "./boot";
import { APP_VERSION } from "../version";

// AD-11: the inline parts of the HTML shell, run the way a browser runs them.

describe("early input, before React listens", () => {
    beforeAll(() => {
        // Runs once, like the inline <script> in <head>: its listeners stay on the document.
        new Function(EARLY_INPUT_SCRIPT)();
    });
    afterEach(() => {
        document.body.innerHTML = "";
        delete window.__reactListening;
        delete window.__earlyTap;
    });

    function page() {
        document.body.innerHTML = `
            <div id="root">
                <form id="login"><input name="password" value="secret" /><button type="submit" id="submit">Log in</button></form>
                <button type="button" id="menu"><span id="menu-label">Menu</span></button>
                <a href="#x" id="link">Link</a>
            </div>
            <button type="button" id="outside">Outside</button>`;
        return (id: string) => document.getElementById(id) as HTMLElement;
    }

    /** Clicks and reports whether a submit event fired and whether something cancelled it. */
    function clickAndWatchSubmit(el: HTMLElement) {
        let submitted: boolean | undefined;
        const form = document.getElementById("login") as HTMLFormElement;
        const watch = (e: Event) => {
            submitted = !e.defaultPrevented;
            e.preventDefault(); // jsdom can't navigate; the outcome is already recorded
        };
        form.addEventListener("submit", watch);
        el.click();
        form.removeEventListener("submit", watch);
        return submitted;
    }

    it("remembers the last button tapped inside #root, also through a child element", () => {
        const $ = page();
        $("submit").click();
        $("menu-label").click();
        expect(window.__earlyTap).toBe($("menu"));
    });

    it("ignores taps on links and on buttons outside #root", () => {
        const $ = page();
        $("link").click();
        $("outside").click();
        expect(window.__earlyTap).toBeUndefined();
    });

    it("blocks the native form submit (a page reload, and a GET with every named field, the password too, in the URL)", () => {
        const $ = page();
        expect(clickAndWatchSubmit($("submit"))).toBe(false);
    });

    it("leaves taps and submits to React once it listens", () => {
        const $ = page();
        window.__reactListening = true;
        expect(clickAndWatchSubmit($("submit"))).toBe(true);
        $("menu").click();
        expect(window.__earlyTap).toBeUndefined();
    });
    it("drops a remembered tap once the visitor goes back to typing, so a half-corrected form is not sent", () => {
        const $ = page();
        $("submit").click();
        expect(window.__earlyTap).toBe($("submit"));
        document.querySelector("input")!.dispatchEvent(new Event("input", { bubbles: true }));
        expect(window.__earlyTap).toBeUndefined();
    });

    it("keeps a remembered tap when the typed values are handed over to React", () => {
        const $ = page();
        $("submit").click();
        window.__reactListening = true;
        document.querySelector("input")!.dispatchEvent(new Event("input", { bubbles: true }));
        expect(window.__earlyTap).toBe($("submit"));
    });

    it("drops a remembered tap once the user taps again after React listens, so it is not replayed on top (no double action)", () => {
        const $ = page();
        $("menu").click(); // before React: remembered for the replay
        expect(window.__earlyTap).toBe($("menu"));

        window.__reactListening = true; // hydrating: React handles this tap itself
        $("menu").click();

        expect(window.__earlyTap).toBeUndefined();
    });
});

describe("bundle that fails to load (a page naming a bundle the current deploy doesn't have)", () => {
    function storage(initial: Record<string, string> = {}) {
        const data = { ...initial };
        return {
            data,
            getItem: (k: string) => data[k] ?? null,
            setItem: (k: string, v: string) => {
                data[k] = v;
            },
        };
    }
    /** Runs the inline script on a page of its own; `fail` fails the load of a script the way a browser does (no bubbling). */
    function openPage(sessionStorage: unknown, pathname = "/auth/login") {
        const page = document.implementation.createHTMLDocument();
        const events = new EventTarget();
        const win = {} as { __reloadOnce: () => boolean };
        const location = { reload: vi.fn(), pathname };
        const { addEventListener, removeEventListener } = EventTarget.prototype;
        new Function(
            "document",
            "sessionStorage",
            "location",
            "window",
            "addEventListener",
            "removeEventListener",
            BUNDLE_RETRY_SCRIPT
        )(page, sessionStorage, location, win, addEventListener.bind(events), removeEventListener.bind(events));
        const fail = (src = "https://app.test/_app/bundle.0ld0ld00.js", className = BUNDLE_SCRIPT_CLASS) => {
            const script = page.createElement("script");
            script.className = className;
            script.src = src;
            page.head.appendChild(script);
            script.dispatchEvent(new Event("error"));
        };
        return { fail, events, reload: location.reload, reloadOnce: () => win.__reloadOnce() };
    }

    it("reloads the page once to get the current HTML", () => {
        const store = storage();
        const { fail, reload } = openPage(store);
        fail();
        expect(reload).toHaveBeenCalledTimes(1);
        expect(store.data).toEqual({ [`reload-once:${APP_VERSION}:/auth/login`]: "1" });
    });

    it("reloads once however many of the page's files are missing, and never again after that", () => {
        const store = storage();
        const first = openPage(store);
        for (const name of ["vendor", "bundle", "page-login"]) first.fail(`https://app.test/_app/${name}.0ld0ld00.js`);
        expect(first.reload).toHaveBeenCalledTimes(1);
        const second = openPage(store);
        for (const name of ["page-login", "bundle", "vendor"]) second.fail(`https://app.test/_app/${name}.0ld0ld00.js`);
        expect(second.reloadOnce()).toBe(false);
        expect(second.reload).not.toHaveBeenCalled();
    });

    it("still gets one reload on another page, and in another version (a later deploy)", () => {
        const store = storage({ [`reload-once:${APP_VERSION}:/auth/login`]: "1", "reload-once:0.0.1:/": "1" });
        const { fail, reload } = openPage(store, "/");
        fail();
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it("leaves the visitor alone who is already on the way to another page: the browser dropped the file for that", () => {
        const store = storage();
        const { fail, events, reload } = openPage(store);
        events.dispatchEvent(new Event("beforeunload"));
        fail();
        expect(reload).not.toHaveBeenCalled();
        expect(store.data).toEqual({});
    });

    it("stops listening for that once the page is loaded, so the browser can keep the page for the back button", () => {
        const { fail, events, reload } = openPage(storage());
        events.dispatchEvent(new Event("load"));
        events.dispatchEvent(new Event("beforeunload"));
        fail();
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it("does nothing (and throws nothing) when sessionStorage is blocked, rather than risk a reload loop", () => {
        const { fail, reload, reloadOnce } = openPage({
            getItem: () => {
                throw new Error("SecurityError");
            },
        });
        expect(() => fail()).not.toThrow();
        expect(reloadOnce()).toBe(false);
        expect(reload).not.toHaveBeenCalled();
    });

    it("does not reload when something other than the bundle fails to load", () => {
        const store = storage();
        const { fail, reload } = openPage(store);
        fail("https://app.test/other.js", "other");
        expect(reload).not.toHaveBeenCalled();
        expect(store.data).toEqual({});
    });
});

describe("the line at the top while the page gets ready: markup and CSS", () => {
    it("is a progress bar with a name for screen readers, and adds no text to the page", () => {
        document.body.innerHTML = LOADER_HTML;
        const loader = document.getElementById("server-loader")!;
        expect(loader).toHaveAttribute("role", "progressbar");
        expect(loader).toHaveAccessibleName("Loading");
        expect(loader.textContent.trim()).toBe("");
        document.body.innerHTML = "";
    });

    it("covers nothing: a thin line at the top that lets every tap through", () => {
        const [rule] = /#server-loader \{[^}]*\}/.exec(LOADER_CSS)!;
        expect(rule).toContain("height: 3px;");
        expect(rule).toContain("pointer-events: none;");
        expect(rule).not.toMatch(/bottom:|inset:|backdrop-filter/);
    });

    it("shows only after 0.15 s (no flash on a fast load) and goes away by itself after 10 s, in case the bundle never runs", () => {
        expect(LOADER_FADE_AFTER_S).toBe(10);
        expect(LOADER_CSS).toContain(
            "opacity: 0;\n                animation: boot-loader-in 0.2s 0.15s forwards, boot-loader-out 0.3s 10s forwards;"
        );
        expect(LOADER_CSS).toContain("@keyframes boot-loader-in { to { opacity: 1; } }");
        expect(LOADER_CSS).toMatch(/@keyframes boot-loader-out \{[^@]*to \{ opacity: 0; visibility: hidden; \} \}/);
    });

    it("uses plain CSS only (no Tailwind classes, which older Safari drops)", () => {
        expect(LOADER_HTML).not.toMatch(/class="[^"]*\b(fixed|flex|animate-|bg-|z-\[)/);
    });

    it("stands still for people who ask for reduced motion", () => {
        expect(LOADER_CSS).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[^}]*animation: none;/);
    });
});
