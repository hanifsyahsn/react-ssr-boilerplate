import type { Page } from "@playwright/test";
import { expect, hydrated, open, signIn, submitPassword, test } from "./fixtures";

/** Counts the pages loaded from the server from now on: a link handled by React loads none. */
function countPageLoads(page: Page): () => number {
    let loads = 0;
    page.on("request", (request) => {
        if (request.isNavigationRequest()) loads++;
    });
    return () => loads;
}

test.describe("pages come from the server and then react", () => {
    const pages = [
        { path: "/", status: 200, heading: "Home" },
        { path: "/auth/login", status: 200, heading: "Login" },
        { path: "/no-such-page", status: 404, heading: "404 - Page Not Found" },
    ];
    for (const { path, status, heading } of pages) {
        test(`${path} answers ${status} with its content already in the HTML`, async ({ page }) => {
            const res = await page.request.get(path);
            expect(res.status()).toBe(status);
            expect(await res.text()).toContain(`<h1>${heading}</h1>`);
            await open(page, path);
            await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
        });
    }

    test("a link opens the next page in the browser, without loading the site again", async ({ page }) => {
        await open(page, "/no-such-page");
        const loads = countPageLoads(page);
        await page.getByRole("link", { name: "Home" }).click();
        await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
        await page.getByRole("link", { name: "Login" }).click();
        await expect(page.getByRole("heading", { level: 1, name: "Login" })).toBeVisible();
        expect(loads()).toBe(0);
    });

    test("an encoded path opens the same page as the plain one", async ({ page }) => {
        const res = await page.goto("/auth/%6Cogin");
        expect(res?.status()).toBe(200);
        await hydrated(page);
        await submitPassword(page);
        await expect(page.getByLabel("Sign-in code")).toBeVisible();
    });
});

test("the scripts and the stylesheet travel compressed, at less than half their size", async ({ page }) => {
    const answers = new Map<string, string | undefined>();
    page.on("response", (res) => {
        const { pathname } = new URL(res.url());
        if (/^\/_app\/.+\.(js|css)$/.test(pathname)) answers.set(pathname, res.headers()["content-encoding"]);
    });
    await open(page, "/");
    expect([...answers.keys()].map((name) => name.split(".").pop()).sort()).toEqual(["css", "js", "js", "js"]);
    let [sent, plain] = [0, 0];
    for (const [name, encoding] of answers) {
        expect(encoding, name).toMatch(/^(br|gzip)$/);
        const size = async (accept: string) =>
            Number(
                (await page.request.get(name, { headers: { "Accept-Encoding": accept } })).headers()["content-length"]
            );
        sent += await size(encoding as string);
        plain += await size("identity");
    }
    expect(sent).toBeLessThan(plain / 2);
});

test("the code font is downloaded only on the step that shows a code", async ({ page }) => {
    const fonts: string[] = [];
    page.on("response", (res) => {
        if (/\.woff2$/.test(res.url())) fonts.push(`${res.status()} ${new URL(res.url()).pathname}`);
    });
    await open(page, "/");
    await open(page, "/auth/login");
    await page.waitForLoadState("networkidle");
    expect(fonts).toEqual([]);

    await submitPassword(page);
    await page.getByLabel("Sign-in code").fill("104568");
    await expect
        .poll(() => fonts)
        .toEqual([expect.stringMatching(/^200 \/_app\/jetbrains-mono-latin-wght-normal\.[0-9a-f]{8}\.woff2$/)]);
    // Polled: the answer's headers arrive before the browser has read and unpacked the font.
    await expect.poll(() => page.evaluate(() => document.fonts.check('16px "JetBrains Mono"', "104568"))).toBe(true);
});

test.describe("at phone width", () => {
    test.use({ viewport: { width: 390, height: 800 } });

    // Measured on the body: `overflow-x: hidden` (global.css) keeps the document as wide as the screen whatever is in
    // it, so what is too wide doesn't scroll, it is cut off.
    const fits = (page: Page) => page.evaluate(() => document.body.scrollWidth <= document.documentElement.clientWidth);

    for (const path of ["/", "/auth/login", "/auth/register", "/auth/forgot-password", "/no-such-page"]) {
        test(`${path} fits the screen, nothing is cut off at the side`, async ({ page }) => {
            await open(page, path);
            expect(await fits(page)).toBe(true);
        });
    }

    test("the code step and the account pages fit the screen, nothing is cut off at the side", async ({ page }) => {
        await open(page, "/auth/login");
        await submitPassword(page);
        await expect(page.getByLabel("Sign-in code")).toBeVisible();
        expect(await fits(page)).toBe(true);

        await page.getByRole("button", { name: "Use a different account" }).click();
        await signIn(page);
        await open(page, "/account/devices");
        // The list arrives after the page: measuring earlier would only see "Loading your devices…".
        await expect(page.getByRole("list", { name: "Signed-in devices" })).toBeVisible();
        expect(await fits(page), "devices").toBe(true);
        await open(page, "/account/password");
        await expect(page.getByLabel("Current password")).toBeVisible();
        expect(await fits(page), "change password").toBe(true);
    });
});

test("the browser gets the icons and the manifest the page names", async ({ page }) => {
    await open(page, "/");
    const links = await page
        .locator('link[rel="icon"], link[rel="apple-touch-icon"], link[rel="manifest"]')
        .evaluateAll((all) => all.map((link) => (link as HTMLLinkElement).href));
    expect(links).toHaveLength(4);
    const manifest = await (await page.request.get("/manifest.webmanifest")).json();
    for (const url of [...links, ...manifest.icons.map((icon: { src: string }) => icon.src)]) {
        const res = await page.request.get(url);
        expect(res.status(), url).toBe(200);
        expect(res.headers()["content-type"], url).not.toContain("html");
    }
    // The page policy (AD-40) lets the browser itself load them: an icon as an image, the manifest by a fetch.
    const loads = await page.evaluate(async () => {
        const image = new Image();
        image.src = "/favicon.svg";
        await image.decode();
        return [image.naturalWidth > 0, (await fetch("/manifest.webmanifest")).ok];
    });
    expect(loads).toEqual([true, true]);
});
