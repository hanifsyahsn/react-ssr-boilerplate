import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { buildLayersPage } from "./layers/build";

// AD-34 in real browsers, at phone width: what jsdom can't show (scrolling, stacking, focus on a click in Safari).

let built: { js: string; css: string };

test.beforeAll(async ({ browserName }) => {
    test.setTimeout(180_000);
    built = await buildLayersPage(
        path.join(__dirname, "../test-results", `layers-${browserName}-${test.info().workerIndex}`)
    );
});

test.use({ viewport: { width: 390, height: 700 }, hasTouch: true });

test.beforeEach(async ({ page }) => {
    await page.route("**/layers.js", (route) => route.fulfill({ contentType: "text/javascript", body: built.js }));
    await page.route("**/layers.css", (route) => route.fulfill({ contentType: "text/css", body: built.css }));
    await page.route(/\/layers(\/other)?$/, (route) =>
        route.fulfill({
            contentType: "text/html",
            body: `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
                <title>Layers</title><link rel="stylesheet" href="/layers.css"></head><body><div id="root"></div><script src="/layers.js"></script></body></html>`,
        })
    );
    await page.goto("/layers");
    await expect(button(page, "Account")).toBeVisible();
});

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
const dialog = (page: Page, name: string | RegExp = /^A-title/) => page.getByRole("dialog", { name });
const scrolled = (page: Page) => page.evaluate(() => window.scrollY);

test("a menu's items are rows of a list, a dialog's field and buttons are boxes", async ({ page }) => {
    const border = (name: string) => button(page, name).evaluate((el) => getComputedStyle(el).borderTopWidth);
    await button(page, "Account").tap();
    expect(await border("Edit")).toBe("0px");
    const link = page.getByRole("link", { name: "Other page" });
    expect(await link.evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe("none");
    await button(page, "Edit").tap();
    await expect(dialog(page)).toBeVisible();
    expect(await border("Delete")).toBe("1px");
    expect(await page.getByLabel("Name").evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("1px");
});

test("menu: a tap outside only closes it, the next one presses what is underneath", async ({ page }) => {
    await button(page, "Account").tap();
    await expect(button(page, "Edit")).toBeVisible();
    await button(page, /^Pressed/).tap();
    await expect(button(page, "Edit")).toHaveCount(0);
    await expect(button(page, "Pressed 0 times")).toBeVisible();
    await button(page, /^Pressed/).tap();
    await expect(button(page, "Pressed 1 times")).toBeVisible();
});

test("menu: the page and a wide table still scroll while it is open", async ({ page }) => {
    await button(page, "Account").click();
    await page.mouse.move(200, 500);
    await page.mouse.wheel(0, 200);
    await expect.poll(() => scrolled(page)).toBeGreaterThan(0);
    await page.getByTestId("table").hover();
    await page.mouse.wheel(150, 0);
    await expect.poll(() => page.getByTestId("table").evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    await expect(button(page, "Edit")).toHaveCount(1);
});

test("menu: Esc gives the focus back to its button, the back button closes it", async ({ page }) => {
    await button(page, "Account").click();
    await page.keyboard.press("Escape");
    await expect(button(page, "Edit")).toHaveCount(0);
    await expect(button(page, "Account")).toBeFocused();
    await button(page, "Account").click();
    await page.getByRole("link", { name: "Other page" }).click();
    await expect(page.getByRole("heading", { name: "Other page" })).toBeAttached();
    await expect(button(page, "Edit")).toHaveCount(0);
    await button(page, "Account").click();
    await expect(button(page, "Edit")).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/layers$/);
    await expect(button(page, "Edit")).toHaveCount(0);
});

test("dialog: the page behind stays where it is, the content scrolls, title and buttons stay in view", async ({
    page,
}) => {
    await button(page, "Open dialog").click();
    await expect(dialog(page)).toBeFocused();
    const lastLine = dialog(page).getByText("Dialog Line 60");
    await expect(lastLine).not.toBeInViewport();
    await dialog(page).getByText("Dialog Line 3", { exact: true }).hover();
    await page.mouse.wheel(0, 10_000);
    await expect(lastLine).toBeInViewport();
    await page.mouse.wheel(0, 500); // at its end: must not go on in the page
    await page.mouse.move(195, 8); // the backdrop
    await page.mouse.wheel(0, 500);
    await page.waitForTimeout(300);
    expect(await scrolled(page)).toBe(0);
    await expect(button(page, "Delete")).toBeInViewport({ ratio: 1 });
    await expect(dialog(page).getByRole("heading")).toBeInViewport({ ratio: 1 });
    const box = await dialog(page).boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
});

test("dialog: a tap beside it only closes it, the focus goes back and the page scrolls again", async ({ page }) => {
    await button(page, "Open dialog").click();
    await page.touchscreen.tap(195, 8);
    await expect(dialog(page)).toHaveCount(0);
    await expect(button(page, "Open dialog")).toBeFocused();
    await page.mouse.move(200, 600);
    await page.mouse.wheel(0, 200);
    await expect.poll(() => scrolled(page)).toBeGreaterThan(0);
});

test("dialog: nothing behind it takes the focus or is read out, and it is all back afterwards", async ({ page }) => {
    const behind = () =>
        page.evaluate(() => {
            const pressed = [...document.querySelectorAll("button")].find((el) =>
                el.textContent?.startsWith("Pressed")
            );
            pressed?.focus();
            return document.activeElement === pressed;
        });
    await button(page, "Open dialog").click();
    expect(await behind()).toBe(false);
    await expect(dialog(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(button(page, "Open dialog")).toBeFocused();
    expect(await behind()).toBe(true);
});

test("a confirm over a dialog: Esc closes one at a time, and the page scrolls only after the last", async ({
    page,
}) => {
    await button(page, "Open dialog").click();
    await button(page, "Delete").click();
    await expect(button(page, "Cancel")).toBeFocused();
    await button(page, "Delete for good").click({ trial: true }); // on top, nothing covers it
    await page.keyboard.press("Escape");
    await expect(dialog(page, "Delete it?")).toHaveCount(0);
    await expect(button(page, "Delete")).toBeFocused();
    const overflow = () => page.evaluate(() => getComputedStyle(document.documentElement).overflowY);
    expect(await overflow()).toBe("hidden");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    expect(await overflow()).toBe("auto");
});

test("menu and dialogs pass the accessibility scan", async ({ page }) => {
    const scan = async () =>
        (
            await new AxeBuilder({ page })
                .setLegacyMode()
                .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
                .analyze()
        ).violations;
    await button(page, "Account").click();
    expect(await scan()).toEqual([]);
    await button(page, "Edit").click();
    await button(page, "Delete").click();
    await expect(dialog(page, "Delete it?")).toBeVisible();
    expect(await scan()).toEqual([]);
});
