import type { Page } from "@playwright/test";
import { DEMO, expect, hydrated, test } from "./fixtures";

// AD-11 in real browsers: what a visitor can do with the server's HTML while the scripts are still on their way.

/** Opens the login page and holds its scripts back until `release` is called. */
async function openWithoutScripts(page: Page): Promise<() => void> {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
        release = resolve;
    });
    await page.route("**/_app/*.js", async (route) => {
        await held;
        await route.continue().catch(() => {}); // the test may be over
    });
    await page.goto("/auth/login", { waitUntil: "commit" });
    await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
    return release;
}

const line = (page: Page) => page.getByRole("progressbar", { name: "Loading" });

test("the page can be read at once: only a thin line at the top says it is still loading", async ({ page }) => {
    const release = await openWithoutScripts(page);
    await expect(line(page)).toHaveCSS("opacity", "1");
    expect(await line(page).boundingBox()).toMatchObject({ x: 0, y: 0, height: 3 });
    // What the visitor sees and touches in the middle of the heading and the button is the page itself.
    for (const thing of [page.getByRole("heading", { level: 1 }), page.getByRole("button", { name: "Log in" })]) {
        const onTop = await thing.evaluate((el) => {
            const { left, top, width, height } = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
        });
        expect(onTop).toBe(true);
    }
    release();
    await hydrated(page);
    await expect(line(page)).toHaveCount(0);
});

test("signing in before the scripts are there works: what was typed, ticked and tapped is not lost", async ({
    page,
}) => {
    const release = await openWithoutScripts(page);
    await page.getByLabel("Email").fill(DEMO.email);
    await page.getByRole("textbox", { name: "Password" }).fill(DEMO.password);
    await page.getByRole("checkbox", { name: "Remember this device" }).check();
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page).toHaveURL(/\/auth\/login$/); // no reload, and nothing typed in the address
    const sent = page.waitForRequest("**/api/auth/login");
    release();
    expect((await sent).postDataJSON().data.attributes).toEqual({
        email: DEMO.email,
        password: DEMO.password,
        trust_device: true,
    });
    await expect(page.getByLabel("Sign-in code")).toBeVisible();
});

test("a visitor in the middle of typing keeps the caret when the page gets ready", async ({ page }) => {
    const release = await openWithoutScripts(page);
    const password = page.getByRole("textbox", { name: "Password" });
    await password.fill("password123");
    await password.evaluate((el: HTMLInputElement) => el.setSelectionRange(4, 4));
    release();
    await hydrated(page);
    await page.keyboard.type("X");
    await expect(password).toHaveValue("passXword123");
});
