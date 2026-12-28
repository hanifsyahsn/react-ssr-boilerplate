import type { Page } from "@playwright/test";
import { expect, open, test } from "./fixtures";

// AD-24 in real browsers: focus, caret and the browser's own validation don't exist in jsdom.
const field = (page: Page) => page.getByRole("textbox", { name: "Password" }).or(page.locator("#password"));
const eye = (page: Page) => page.getByRole("button", { name: "Show password" });
const focusedId = (page: Page) => page.evaluate(() => document.activeElement?.id ?? "");

test("showing the password keeps the focus and the caret where they were", async ({ page }) => {
    await open(page, "/auth/login");
    await field(page).fill("password123");
    await field(page).evaluate((el: HTMLInputElement) => el.setSelectionRange(4, 4));
    await eye(page).click();
    await expect(field(page)).toHaveAttribute("type", "text");
    expect(await focusedId(page)).toBe("password");
    await page.keyboard.type("X");
    await expect(field(page)).toHaveValue("passXword123");
});

test("a submit the browser blocks hides the password again, and checking the form alone doesn't", async ({ page }) => {
    await open(page, "/auth/login"); // the email stays empty, so `required` blocks the submit
    await field(page).fill("password123");
    await eye(page).click();
    expect(await page.locator("form").evaluate((form: HTMLFormElement) => form.checkValidity())).toBe(false);
    await expect(field(page)).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(field(page)).toHaveAttribute("type", "password");

    await eye(page).click();
    await expect(field(page)).toHaveAttribute("type", "text");
    await field(page).press("Enter");
    await expect(field(page)).toHaveAttribute("type", "password");
    await expect(page).toHaveURL(/\/auth\/login$/);
});

test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 800 }, hasTouch: true });

    test("tapping the eye of a field without focus doesn't open the keyboard", async ({ page }) => {
        await open(page, "/auth/login");
        await field(page).fill("password123");
        await field(page).blur();
        await eye(page).tap();
        await expect(field(page)).toHaveAttribute("type", "text");
        expect(await focusedId(page)).not.toBe("password");
    });
});
