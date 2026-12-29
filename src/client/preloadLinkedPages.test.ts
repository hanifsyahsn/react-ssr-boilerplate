import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LazyPage } from "../pages/lazyPage";
import { routes } from "../routes";
import { preloadLinkedPages } from "./preloadLinkedPages";

const pageAt = (path: string) => routes.find((route) => route.path === path)?.component as LazyPage;

describe("loading a page ahead, when the pointer or the focus reaches a link to it", () => {
    beforeAll(() => preloadLinkedPages(document));
    beforeEach(() => {
        document.body.innerHTML = `
            <a id="login" href="/auth/login?next=/account/devices"><span id="inside">Login</span></a>
            <a id="elsewhere" href="https://example.com/auth/login">Elsewhere</a>
            <button id="button">No link</button>`;
        return () => vi.restoreAllMocks();
    });

    const reach = (id: string, type: "pointerover" | "focusin") =>
        document.getElementById(id)?.dispatchEvent(new Event(type, { bubbles: true }));

    it.each(["pointerover", "focusin"] as const)(
        "loads the linked page on %s, also through what is inside the link",
        (type) => {
            const preload = vi.spyOn(pageAt("/auth/login"), "preload").mockResolvedValue(() => null);
            reach("inside", type);
            expect(preload).toHaveBeenCalledTimes(1);
        }
    );

    it("loads nothing for a link to another site or something that is no link", () => {
        const spies = routes.map((route) =>
            vi.spyOn(route.component as LazyPage, "preload").mockResolvedValue(() => null)
        );
        reach("elsewhere", "pointerover");
        reach("button", "pointerover");
        document.dispatchEvent(new Event("pointerover"));
        for (const preload of spies) expect(preload).not.toHaveBeenCalled();
    });

    it("stays silent when the file can't be loaded: the visitor hasn't gone anywhere", async () => {
        const unhandled = vi.fn();
        process.on("unhandledRejection", unhandled);
        vi.spyOn(pageAt("/auth/login"), "preload").mockRejectedValue(new Error("gone"));
        reach("login", "pointerover");
        await new Promise((resolve) => setTimeout(resolve, 20));
        process.off("unhandledRejection", unhandled);
        expect(unhandled).not.toHaveBeenCalled();
    });
});
