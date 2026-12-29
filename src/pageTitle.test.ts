import { describe, expect, it } from "vitest";
import { SITE_NAME, pageTitle } from "./pageTitle";
import { routes } from "./routes";
import { htmlDocument } from "./server/render";

describe("page titles", () => {
    const login = routes.find((route) => route.path === "/auth/login");

    it("name the page first, then the app", () => {
        expect(pageTitle(login)).toBe(`Login · ${SITE_NAME}`);
    });

    it("say that a page doesn't exist, also when the page itself found that out", () => {
        expect(pageTitle(login, 404)).toBe(`Page not found · ${SITE_NAME}`);
    });

    it("are different for every page, and only the home page has the app's name alone", () => {
        const titles = routes.map((route) => pageTitle(route));
        expect(new Set(titles).size).toBe(routes.length);
        expect(routes.filter((route) => pageTitle(route) === SITE_NAME).map((route) => route.path)).toEqual(["/"]);
    });

    it("can't add tags to the page", () => {
        const assets = { js: [], css: "", pages: {} };
        const html = htmlDocument({
            appHtml: "",
            state: {},
            title: "</title><script>x",
            liveReloadScript: "",
            nonce: "n",
            assets,
        });
        expect(html).toContain("<title>&lt;/title>&lt;script>x</title>");
    });
});
