import { describe, expect, it } from "vitest";
import { SITE_DESCRIPTION, SITE_NAME, pageDescription, pageTitle } from "./pageTitle";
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

    it("take the page's own name, on one line, and the route's when that is empty", () => {
        expect(pageTitle(login, 200, "Minutes of\n  Monday ")).toBe(`Minutes of Monday · ${SITE_NAME}`);
        for (const nothing of [undefined, null, "", " \n"])
            expect(pageTitle(login, 200, nothing)).toBe(`Login · ${SITE_NAME}`);
        expect(pageTitle(login, 404, "Minutes")).toBe(`Page not found · ${SITE_NAME}`);
    });

    it("can't add tags to the page, nor can a description", () => {
        const assets = { js: [], css: "", pages: {} };
        const html = htmlDocument({
            appHtml: "",
            state: {},
            title: "</title><script>x",
            description: `"><script>x & y`,
            liveReloadScript: "",
            nonce: "n",
            assets,
        });
        expect(html).toContain("<title>&lt;/title>&lt;script>x</title>");
        for (const name of [`name="description"`, `property="og:description"`])
            expect(html).toContain(`<meta ${name} content="&quot;>&lt;script>x &amp; y" />`);
        expect(html).toContain(`<meta property="og:title" content="&lt;/title>&lt;script>x" />`);
    });
});

describe("page descriptions", () => {
    const route = { path: "/a", component: () => null, description: "The page in one sentence." };

    it("are the page's own, else the route's, else what the app is", () => {
        expect(pageDescription(route, 200, "Two\nlines")).toBe("Two lines");
        expect(pageDescription(route, 200, " ")).toBe(route.description);
        expect(pageDescription({ ...route, description: undefined })).toBe(SITE_DESCRIPTION);
        expect(pageDescription(undefined)).toBe(SITE_DESCRIPTION);
    });

    it("of a page that doesn't exist say nothing about the page asked for", () => {
        expect(pageDescription(route, 404, "A secret note")).toBe(SITE_DESCRIPTION);
    });

    it("are cut at 200 characters, never in the middle of an emoji", () => {
        expect(pageDescription(route, 200, "👍".repeat(200))).toBe("👍".repeat(200));
        expect(pageDescription(route, 200, "👍".repeat(201))).toBe(`${"👍".repeat(199)}…`);
    });
});
