import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { BUNDLE_RETRY_SCRIPT, BUNDLE_SCRIPT_ID, EARLY_INPUT_SCRIPT, LOADER_CSS, LOADER_FADE_AFTER_S, LOADER_HTML } from "./boot";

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
    /** Runs the inline script on a page of its own, then fails the load of `src` the way a browser does (no bubbling). */
    function fire(src: string, sessionStorage: unknown, location: { reload: () => void }, id = BUNDLE_SCRIPT_ID) {
        const page = document.implementation.createHTMLDocument();
        new Function("document", "sessionStorage", "location", BUNDLE_RETRY_SCRIPT)(page, sessionStorage, location);
        const script = page.createElement("script");
        script.id = id;
        script.src = src;
        page.head.appendChild(script);
        script.dispatchEvent(new Event("error"));
    }

    it("reloads the page once to get the current HTML", () => {
        const store = storage();
        const location = { reload: vi.fn() };
        fire("https://app.test/_app/bundle.0ld0ld00.js", store, location);
        expect(location.reload).toHaveBeenCalledTimes(1);
        expect(store.data).toEqual({ "bundle-retry:https://app.test/_app/bundle.0ld0ld00.js": "1" });
    });

    it("does not reload again for the same bundle, so a bundle that is really missing can't loop", () => {
        const store = storage({ "bundle-retry:https://app.test/_app/bundle.0ld0ld00.js": "1" });
        const location = { reload: vi.fn() };
        fire("https://app.test/_app/bundle.0ld0ld00.js", store, location);
        expect(location.reload).not.toHaveBeenCalled();
    });

    it("still gets one reload for a different missing bundle (a later deploy)", () => {
        const store = storage({ "bundle-retry:https://app.test/_app/bundle.0ld0ld00.js": "1" });
        const location = { reload: vi.fn() };
        fire("https://app.test/_app/bundle.n3wer000.js", store, location);
        expect(location.reload).toHaveBeenCalledTimes(1);
    });

    it("does nothing (and throws nothing) when sessionStorage is blocked, rather than risk a reload loop", () => {
        const blocked = {
            getItem: () => {
                throw new Error("SecurityError");
            },
        };
        const location = { reload: vi.fn() };
        expect(() => fire("https://app.test/_app/bundle.0ld0ld00.js", blocked, location)).not.toThrow();
        expect(location.reload).not.toHaveBeenCalled();
    });

    it("does not reload when something other than the bundle fails to load", () => {
        const store = storage();
        const location = { reload: vi.fn() };
        fire("https://app.test/other.js", store, location, "other");
        expect(location.reload).not.toHaveBeenCalled();
        expect(store.data).toEqual({});
    });
});

describe("server loader markup and CSS", () => {
    it("is an accessible status with a label for screen readers", () => {
        document.body.innerHTML = LOADER_HTML;
        const loader = document.getElementById("server-loader")!;
        expect(loader.getAttribute("role")).toBe("status");
        expect(loader.getAttribute("aria-live")).toBe("polite");
        expect(loader.textContent).toContain("Loading…");
        document.body.innerHTML = "";
    });

    it("fades out by itself after 10 s and then stops catching taps, in case the bundle never runs", () => {
        expect(LOADER_FADE_AFTER_S).toBe(10);
        expect(LOADER_CSS).toContain("animation: boot-loader-out 0.3s 10s forwards;");
        expect(LOADER_CSS).toMatch(/@keyframes boot-loader-out \{ to \{ opacity: 0; visibility: hidden; \} \}/);
    });

    it("uses plain CSS only (no Tailwind classes, which older Safari drops)", () => {
        expect(LOADER_HTML).not.toMatch(/class="[^"]*\b(fixed|flex|animate-|bg-|z-\[)/);
    });

    it("stops its animations for people who ask for reduced motion", () => {
        expect(LOADER_CSS).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[^}]*animation: none;/);
    });
});
