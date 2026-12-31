import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hotUpdater } from "./hotUpdate";

// What `npm run dev` does with a save in an open tab (hotUpdate.ts). webpack's part is a stand-in: `steps` are the
// updates it has for this tab, one per save, each with the modules that changed. The real one: e2e/hot.spec.ts.
let build: string;
let steps: { to: string; modules: string[] }[];
const next = vi.fn(async () => {
    const step = steps.shift();
    if (!step) return null;
    build = step.to;
    return step.modules;
});

const sheets = () => [...document.querySelectorAll("link")].map((link) => link.getAttribute("href"));
/** What the browser says about the stylesheet it was just given. */
const answer = async (type: "load" | "error") => {
    await vi.waitFor(() => expect(sheets()).toHaveLength(2));
    document.querySelectorAll("link")[1].dispatchEvent(new Event(type));
};

const tab = () => hotUpdater({ build: () => build, next });

describe("a save while the tab is open (npm run dev)", () => {
    beforeEach(() => {
        steps = [];
        next.mockClear();
        build = "one";
        document.head.innerHTML = '<link rel="stylesheet" href="/_app/styles.1.css">';
    });
    afterEach(() => {
        document.head.innerHTML = "";
    });

    it("takes over a changed component without loading the page again", async () => {
        const update = tab();
        steps = [{ to: "two", modules: ["./src/pages/App.tsx"] }];
        expect(await update("two", "/_app/styles.1.css")).toBe(true);
        expect(next).toHaveBeenCalledOnce();
        expect(sheets()).toEqual(["/_app/styles.1.css"]);
    });

    it("takes over every save it missed, one after the other", async () => {
        const update = tab();
        steps = [
            { to: "two", modules: ["a"] },
            { to: "three", modules: [] },
            { to: "four", modules: [] },
        ];
        expect(await update("four", "/_app/styles.1.css")).toBe(true);
        expect(next).toHaveBeenCalledTimes(3);
    });

    it("keeps the old stylesheet until the new one is there, so the page is never without", async () => {
        const update = tab();
        const done = update("one", "/_app/styles.2.css");
        await vi.waitFor(() => expect(sheets()).toEqual(["/_app/styles.1.css", "/_app/styles.2.css"]));
        await answer("load");
        expect(await done).toBe(true);
        expect(sheets()).toEqual(["/_app/styles.2.css"]);
    });

    it("takes two quick saves one after the other", async () => {
        const update = tab();
        steps = [
            { to: "two", modules: ["a"] },
            { to: "three", modules: ["a"] },
        ];
        const first = update("two", "/_app/styles.2.css");
        const second = update("three", "/_app/styles.2.css");
        await vi.waitFor(() => expect(sheets()).toHaveLength(2));
        expect(next).not.toHaveBeenCalled(); // the second waits for the first, which waits for its stylesheet
        await answer("load");
        expect(await Promise.all([first, second])).toEqual([true, true]);
        expect(next).toHaveBeenCalledTimes(2);
    });

    describe("can't take over, so the page has to load again", () => {
        it.each([
            [
                "the store or the routes changed (webpack throws)",
                () => next.mockRejectedValueOnce(new Error("Aborted")),
            ],
            ["npm run dev was started again meanwhile: there is no way from this tab's build", () => {}],
            [
                "the steps lead in a circle",
                () => {
                    // Whoever goes round and round gets there in the end, and would have been in it for good without.
                    steps = ["three", "one", "three", "one", "two"].map((to) => ({ to, modules: ["a"] }));
                },
            ],
            ["only the server's own code changed", () => (steps = [{ to: "two", modules: [] }])],
        ])("%s", async (_case, arrange) => {
            const update = tab();
            arrange();
            expect(await update("two", "/_app/styles.1.css")).toBe(false);
        });

        it("the new stylesheet can't be loaded", async () => {
            const update = tab();
            const done = update("one", "/_app/styles.2.css");
            await answer("error");
            expect(await done).toBe(false);
        });

        it("the page has no stylesheet to change", async () => {
            document.head.innerHTML = "";
            const update = tab();
            expect(await update("one", "/_app/styles.2.css")).toBe(false);
        });
    });
});
