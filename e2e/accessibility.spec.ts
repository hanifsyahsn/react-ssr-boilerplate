import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, open, signIn, submitPassword, test } from "./fixtures";

/** WCAG 2.1 A and AA rules a machine can check: names of controls, contrast, language, landmarks... */
async function barriers(page: Page): Promise<string[]> {
    // Legacy mode only leaves out frames of other sites, which no page has. The normal mode opens an extra tab for every
    // scan, up to 8 s in WebKit.
    const { violations } = await new AxeBuilder({ page })
        .setLegacyMode()
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
    return violations.flatMap(({ id, help, nodes }) => nodes.map((node) => `${id}: ${help} -> ${node.target.join(" ")}`));
}

for (const path of [
    "/",
    "/auth/login",
    "/auth/register",
    "/auth/forgot-password",
    "/reset-password?token=e2e",
    "/no-such-page",
]) {
    test(`${path} has no accessibility barrier a machine can find`, async ({ page }) => {
        await open(page, path);
        expect(await barriers(page)).toEqual([]);
    });
}

test("a dead verification link has none, once its answer is there", async ({ page }) => {
    await open(page, "/verify-email?token=e2e");
    await expect(page.getByRole("alert")).toBeVisible();
    expect(await barriers(page)).toEqual([]);
});

test("a sign-in error and the code step have none either", async ({ page }) => {
    await open(page, "/auth/login");
    await submitPassword(page, "not-the-password");
    await expect(page.getByRole("alert")).toBeVisible();
    expect(await barriers(page), "error").toEqual([]);

    await submitPassword(page);
    await expect(page.getByLabel("Sign-in code")).toBeVisible();
    expect(await barriers(page), "code step").toEqual([]);
});

test("the account pages have none either", async ({ page }) => {
    await open(page, "/auth/login");
    await signIn(page);
    await open(page, "/account/devices");
    await expect(page.getByRole("list", { name: "Signed-in devices" })).toBeVisible();
    expect(await barriers(page), "devices").toEqual([]);
    await open(page, "/account/password");
    expect(await barriers(page), "change password").toEqual([]);
});
