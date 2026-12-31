import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { ERROR_TITLE } from "../src/components/error-screen/errorText";
import { expect, hydrated, open, test } from "./fixtures";

// Each page's code is a file of its own (src/routes.ts, src/pages/lazyPage.tsx).

/** Names of the page files loaded so far, without their hash. */
function pageFiles(page: Page): string[] {
    const files: string[] = [];
    page.on("request", (request) => {
        const name = /\/_app\/(page-[\w-]+)\.[0-9a-f]{8}\.js$/.exec(request.url())?.[1];
        if (name) files.push(name);
    });
    return files;
}

/** Pages loaded from the server from now on. */
function pageLoads(page: Page): string[] {
    const loads: string[] = [];
    page.on("request", (request) => {
        if (request.isNavigationRequest()) loads.push(new URL(request.url()).pathname);
    });
    return loads;
}

test("a visit loads only the code of the page asked for; another page's code comes with the way there", async ({
    page,
}) => {
    const files = pageFiles(page);
    await open(page, "/");
    expect(files).toEqual(["page-home"]);
    await page.getByRole("link", { name: "Login" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Login" })).toBeVisible();
    expect(files).toEqual(["page-home", "page-login"]);
});

test("the pointer over a link already loads that page", async ({ page }) => {
    const files = pageFiles(page);
    await open(page, "/");
    await page.getByRole("link", { name: "Login" }).hover();
    await expect.poll(() => files).toEqual(["page-home", "page-login"]);
    await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
});

test("the old page stays, and works, until a slow next page is there", async ({ page }) => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
        release = resolve;
    });
    await page.route("**/_app/page-login.*.js", async (route) => {
        await held;
        await route.continue();
    });
    await open(page, "/no-such-page");
    await page.getByRole("link", { name: "Login" }).click();
    await expect(page).toHaveURL("/auth/login");
    await expect(page.getByRole("heading", { level: 1, name: "404 - Page Not Found" })).toBeVisible();
    release();
    await expect(page.getByRole("heading", { level: 1, name: "Login" })).toBeVisible();
});

test("a browser that doesn't know 'strict-dynamic' (Safari before 15.4) may load the next page's file too", async ({
    page,
}) => {
    await page.route("/", async (route) => {
        const response = await route.fetch();
        const headers = response.headers();
        const policy = headers["content-security-policy"] ?? "";
        const older = policy.replace(" 'strict-dynamic'", ""); // such a browser skips the word
        expect(older).not.toBe(policy);
        await route.fulfill({ response, headers: { ...headers, "content-security-policy": older } });
    });
    await open(page, "/");
    const loads = pageLoads(page);
    await page.getByRole("link", { name: "Login" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Login" })).toBeVisible();
    expect(loads).toEqual([]);
});

test("a tab whose version may not go on can only refresh, whatever the page does", async ({ page }) => {
    let next = "retry: 1\ndata: another-build\n\n";
    await page.route(/\/__livereload\?v=/, (route) => route.fulfill({ contentType: "text/event-stream", body: next }));
    await page.clock.install();
    await open(page, "/auth/login");
    await page.clock.fastForward("05:00");
    await expect(page.getByRole("alert").filter({ hasText: "A new version is available." })).toBeVisible();

    next = `: refresh required\n${next}`;
    await page.clock.fastForward("05:00");
    const dialog = page.getByRole("alertdialog", { name: "Please refresh to continue" });
    const refresh = dialog.getByRole("button", { name: "Refresh" });
    await expect(refresh).toBeFocused();
    await expect(page.getByRole("alert").filter({ hasText: "A new version is available." })).toHaveCount(0);
    expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);

    for (const key of ["Tab", "Shift+Tab", "Escape", "Tab"]) await page.keyboard.press(key);
    await expect(refresh).toBeFocused();
    // The field under it takes neither a click nor the focus.
    const box = await page.locator("#email").boundingBox();
    if (box) await page.mouse.click(box.x + 5, box.y + 5);
    await page.locator("#email").evaluate((field) => field.focus());
    await expect(page.locator("#email")).not.toBeFocused();

    const loads = pageLoads(page);
    const loaded = page.waitForEvent("load");
    await refresh.click();
    await loaded;
    expect(loads).toEqual(["/auth/login"]);
    await expect(dialog).toHaveCount(0);
});

test.describe("a tab left open while a new version was deployed", () => {
    /** The login page's file is gone, as after a deploy, for the first `failures` requests. */
    async function losePageFile(page: Page, failures = Number.POSITIVE_INFINITY) {
        let failed = 0;
        await page.route("**/_app/page-login.*.js", async (route) => {
            if (failed++ < failures) await route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" });
            else await route.continue();
        });
    }

    /** What the browser itself says about the refused file; anything else still fails the test. */
    const refusedFile = /page-login|Loading chunk|MIME type|Failed to load resource/;

    test("gets the page asked for from the server, once, when its file is gone", async ({ page, problems }) => {
        await open(page, "/");
        await losePageFile(page, 2); // the pointer on the link asks first, the click a second time
        const loads = pageLoads(page);
        const loaded = page.waitForEvent("load");
        await page.getByRole("link", { name: "Login" }).click();
        await loaded;
        await hydrated(page);
        await expect(page.getByRole("heading", { level: 1, name: "Login" })).toBeVisible();
        await page.getByLabel("Email").fill("someone@example.com");
        expect(loads).toEqual(["/auth/login"]);
        expect(problems.splice(0).filter((problem) => !refusedFile.test(problem))).toEqual([]);
    });

    test("shows the error screen after one reload when the file stays gone, and the rest of the site still works", async ({
        page,
        problems,
    }) => {
        await open(page, "/");
        await losePageFile(page);
        const loads = pageLoads(page);
        await page.getByRole("link", { name: "Login" }).click();
        await expect(page.getByText(ERROR_TITLE)).toBeVisible();
        await page.getByRole("link", { name: "Home" }).click();
        await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
        expect(loads).toEqual(["/auth/login"]);
        expect(problems.splice(0).filter((problem) => !refusedFile.test(problem))).toEqual([]);
    });

    test("a visitor who leaves while a page's file is on its way gets where they are going", async ({ page }) => {
        let release = () => {};
        const held = new Promise<void>((resolve) => {
            release = resolve;
        });
        await page.route("**/_app/page-login.*.js", async (route) => {
            await held;
            await route.continue().catch(() => {}); // dropped meanwhile
        });
        await open(page, "/");
        const loads = pageLoads(page);
        const asked = page.waitForRequest(/page-login/);
        await page.getByRole("link", { name: "Login" }).click();
        await asked;
        await page.goto("/auth/register");
        release();
        await hydrated(page);
        await page.waitForTimeout(300);
        await expect(page.getByLabel("Email")).toBeVisible();
        expect(loads).toEqual(["/auth/register"]);
    });

    test("stays where it is when only the pointer touched the link", async ({ page, problems }) => {
        await open(page, "/auth/register");
        await losePageFile(page);
        await page.getByLabel("Email").fill("someone@example.com");
        const refused = page.waitForResponse(/page-login/);
        await page.getByRole("link", { name: "Login" }).first().hover();
        await refused;
        await page.waitForTimeout(300);
        await expect(page.getByLabel("Email")).toHaveValue("someone@example.com");
        problems.splice(0);
    });
});
