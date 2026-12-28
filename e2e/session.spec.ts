import type { BrowserContext, Page } from "@playwright/test";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "../src/service/session";
import { DEMO, expect, open, signIn, submitCode, submitPassword, test } from "./fixtures";

const loginPage = (page: Page) => page.getByRole("heading", { level: 1, name: "Login" });
const signedIn = (page: Page) => page.getByRole("button", { name: "Logout" });

test.describe("sign-in", () => {
    test("a wrong password says so and stays on the login page", async ({ page }) => {
        await open(page, "/auth/login");
        await submitPassword(page, "not-the-password");
        await expect(page.getByRole("alert")).toBeVisible();
        await expect(page).toHaveURL(/\/auth\/login$/);
        await expect(signedIn(page)).toHaveCount(0);
    });

    test("a wrong code says so, and the right one still signs in", async ({ page }) => {
        await open(page, "/auth/login");
        await submitPassword(page);
        await submitCode(page, "000000");
        await expect(page.getByRole("alert")).toBeVisible();
        await expect(signedIn(page)).toHaveCount(0);
        await submitCode(page);
        await expect(signedIn(page)).toBeVisible();
    });

    test("a reload keeps the user signed in, already in the server's HTML", async ({ page }) => {
        await open(page, "/auth/login");
        await signIn(page);
        const html = await (await page.request.get("/")).text();
        expect(html).toContain("Demo User");
        await page.reload();
        await expect(signedIn(page)).toBeVisible();
    });

    test("logout signs out for good, also after a reload", async ({ page, context }) => {
        await open(page, "/auth/login");
        await signIn(page);
        await page.getByRole("button", { name: "Logout" }).click();
        await expect(loginPage(page)).toBeVisible();
        expect((await context.cookies()).map((cookie) => cookie.name)).not.toContain(ACCESS_COOKIE);
        await page.goto("/account/devices");
        await expect(loginPage(page)).toBeVisible();
    });

    test("logout on a page that needs a sign-in doesn't lead the next one back there", async ({ page }) => {
        await open(page, "/auth/login");
        await signIn(page);
        await open(page, "/account/devices");
        await page.getByRole("button", { name: "Logout" }).click();
        await expect(loginPage(page)).toBeVisible();
        await expect(page).toHaveURL("/auth/login");
    });
});

test.describe("a page that needs a sign-in", () => {
    test("sends a guest to the login page before anything is shown", async ({ page }) => {
        const res = await page.request.get("/account/devices", { maxRedirects: 0 });
        expect(res.status()).toBe(302);
        expect(res.headers().location).toBe("/auth/login?next=%2Faccount%2Fdevices");
        expect(await res.text()).not.toContain("Signed-in devices");
    });

    test("opens after the sign-in it asked for", async ({ page }) => {
        await open(page, "/account/devices");
        await expect(loginPage(page)).toBeVisible();
        await signIn(page);
        await expect(page).toHaveURL(/\/account\/devices$/);
        await expect(page.getByRole("heading", { level: 1, name: "Signed-in devices" })).toBeVisible();
    });
});

test.describe("an access token that has run out", () => {
    /** The mock's access token carries its expiry: this one ended in 1970. */
    async function expireAccessToken(context: BrowserContext): Promise<void> {
        const cookies = await context.cookies();
        const access = cookies.find((cookie) => cookie.name === ACCESS_COOKIE);
        if (!access) throw new Error("not signed in: there is no access cookie to expire");
        await context.addCookies([{ ...access, value: "mock-access.1" }]);
    }

    /** The answers to the browser's own refresh calls. */
    function refreshes(page: Page): number[] {
        const statuses: number[] = [];
        page.on("response", (res) => {
            if (new URL(res.url()).pathname === "/api/auth/refresh") statuses.push(res.status());
        });
        return statuses;
    }

    test("is renewed once while the user works, and what they asked for still happens", async ({ page, context }) => {
        await open(page, "/auth/login");
        await signIn(page);
        await expireAccessToken(context);
        const renewed = refreshes(page);
        await page.getByRole("link", { name: "Devices" }).click();
        await expect(page.getByRole("list", { name: "Signed-in devices" })).toBeVisible();
        await expect(signedIn(page)).toBeVisible();
        expect(renewed).toEqual([200]);
    });

    test("is renewed on a page load, without the login page showing up", async ({ page, context }) => {
        await open(page, "/auth/login");
        await signIn(page);
        await expireAccessToken(context);
        const shown: string[] = [];
        page.on("framenavigated", (frame) => shown.push(new URL(frame.url()).pathname));
        await open(page, "/account/devices");
        await expect(page.getByRole("list", { name: "Signed-in devices" })).toBeVisible();
        expect(shown).not.toContain("/auth/login");
    });

    test("sends the user to the login page when it can't be renewed", async ({ page, context }) => {
        await open(page, "/auth/login");
        await signIn(page);
        await expireAccessToken(context);
        await context.clearCookies({ name: REFRESH_COOKIE });
        const renewed = refreshes(page);
        await page.getByRole("link", { name: "Devices" }).click();
        await expect(loginPage(page)).toBeVisible();
        await expect(signedIn(page)).toHaveCount(0);
        expect(renewed.length).toBeLessThanOrEqual(1); // never a loop
        await submitPassword(page, DEMO.password);
        await submitCode(page);
        await expect(signedIn(page)).toBeVisible();
    });
});
