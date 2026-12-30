import type { Page } from "@playwright/test";
import { DEMO, expect, open, submitCode, submitPassword, test } from "./fixtures";

// The layer over the page while a request runs, in real browsers: jsdom gives the focus to elements that are `inert`.

const overlay = (page: Page) => page.getByRole("status").filter({ hasText: "Loading…" });

/** Holds the answers of the sign-in calls back until `go()`. */
async function holdSignIn(page: Page): Promise<{ sent: string[]; go: () => void }> {
    const sent: string[] = [];
    let go = () => {};
    const held = new Promise<void>((resolve) => {
        go = resolve;
    });
    await page.route("**/api/auth/login*/**", (route) => hold(route.request().url(), () => route.continue()));
    await page.route("**/api/auth/login", (route) => hold(route.request().url(), () => route.continue()));
    async function hold(url: string, next: () => Promise<void>) {
        sent.push(new URL(url).pathname);
        await held;
        await next();
    }
    return { sent, go };
}

test("while a request runs the keyboard reaches nothing behind the layer, then the focus is back where it was", async ({
    page,
}) => {
    await open(page, "/auth/login");
    const { sent, go } = await holdSignIn(page);
    await page.getByLabel("Email").fill(DEMO.email);
    const password = page.getByRole("textbox", { name: "Password" });
    await password.fill("not-the-password");
    await password.press("Enter"); // not a click: Safari gives a clicked button no focus
    await expect(overlay(page)).toBeVisible();
    for (const key of ["Tab", "Enter", "Tab", "Enter", " "]) await page.keyboard.press(key);
    expect(await page.evaluate(() => document.activeElement?.closest("#root") === null)).toBe(true);
    await expect(page).toHaveURL(/\/auth\/login$/);
    go();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(overlay(page)).toHaveCount(0);
    await expect(password).toBeFocused();
    expect(sent).toEqual(["/api/auth/login"]);
});

test("going back while a request runs: the focus is on the heading of the page they are on by then", async ({
    page,
}) => {
    await open(page, "/");
    await page.getByRole("link", { name: "Login" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Login" })).toBeFocused();
    const { go } = await holdSignIn(page);
    await submitPassword(page, "not-the-password");
    await expect(overlay(page)).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1, name: "Login" })).toHaveCount(0);
    go();
    await expect(overlay(page)).toHaveCount(0);
    await expect(page.locator("h1")).toBeFocused();
});

test("the sign-in code can be typed at once, when it is asked for and after a wrong one", async ({ page }) => {
    await open(page, "/auth/login");
    await submitPassword(page);
    const field = page.getByLabel("Sign-in code");
    await expect(field).toBeFocused();
    await submitCode(page, "000000");
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(field).toBeFocused();
});

for (const [reducedMotion, shown] of [
    ["reduce", "the word, and nothing moves"],
    ["no-preference", "turning circles"],
] as const) {
    test(`while a request runs, whoever asked for ${reducedMotion === "reduce" ? "less motion" : "nothing"} sees ${shown}`, async ({
        page,
    }) => {
        await page.emulateMedia({ reducedMotion });
        await open(page, "/auth/login");
        const { go } = await holdSignIn(page);
        await submitPassword(page, "not-the-password");
        await expect(overlay(page)).toBeVisible();
        const word = (await overlay(page).getByText("Loading…").boundingBox())?.width ?? 0;
        const moving = await page.evaluate(
            () => document.getAnimations().filter((animation) => animation.playState === "running").length
        );
        if (reducedMotion === "reduce") {
            expect(word).toBeGreaterThan(20);
            expect(moving).toBe(0);
        } else {
            expect(word).toBeLessThan(5); // there for screen readers only
            expect(moving).toBeGreaterThan(0);
        }
        go();
        await expect(overlay(page)).toHaveCount(0);
    });
}
