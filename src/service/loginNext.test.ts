import { describe, expect, it } from "vitest";
import { LOGIN_PATH, ONE_TIME_LINK_PAGES, afterLoginPath, loginUrl, safeNext } from "./loginNext";
import { routes } from "../routes";
import { OFF_SITE_PATHS } from "../test/offSitePaths";

describe("AD-37: a value that could leave this site never becomes a target", () => {
    it.each(OFF_SITE_PATHS)("%s gives /", (_what, value) => {
        expect(safeNext(value)).toBe("/");
        expect(afterLoginPath(value)).toBe("/");
        expect(loginUrl(value)).toBe(LOGIN_PATH);
    });

    it.each([
        ["an encoded backslash inside a name", "/notes/a%5Cb"],
        ["encoded slashes inside a name", "/files/a%2F%2Fb"],
        ["an encoded percent sign", "/notes/50%25"],
        ["an encoded space and accent", "/notes/caf%C3%A9%20au%20lait"],
        ["another address in the query", "/about?from=//evil.example&tab=%09"],
        ["another address in the hash", "/about#//evil.example"],
    ])("a page on this site is kept unchanged: %s", (_what, value) => {
        expect(safeNext(value)).toBe(value);
        expect(afterLoginPath(value)).toBe(value);
    });
});

describe("AD-37: an /api path never becomes a target, however it is spelled", () => {
    it.each([
        ["as written", "/api/me"],
        ["an encoded letter", "/%61pi/me"],
        ["an encoded slash after it", "/api%2Fme"],
        ["an encoded letter in capitals", "/%41PI/me"],
        ["an encoded query mark right after it", "/api%3Fx=1"],
        ["reached through encoded dot segments", "/notes%2F..%2Fapi%2Fme"],
        ["left again only once decoded", "/api/..%2Fnotes"],
    ])("%s gives /", (_what, value) => {
        expect(safeNext(value)).toBe("/");
        expect(loginUrl(value)).toBe(LOGIN_PATH);
    });

    it("a page whose name only starts with api is kept", () => {
        expect(safeNext("/apiary/%61")).toBe("/apiary/%61");
    });
});

describe("afterLoginPath: where a sign-in goes afterwards", () => {
    it.each([
        ["/account/devices", "/account/devices"],
        ["/account/devices?tab=2#top", "/account/devices?tab=2#top"],
        ["/authors", "/authors"],
        ["/about", "/about"],
    ])("goes back to a page on this site: %s", (next, expected) => {
        expect(afterLoginPath(next)).toBe(expected);
    });

    it.each([
        ["no next", null],
        ["another site", "https://evil.example/account"],
        ["a protocol-relative host", "//evil.example"],
        ["a backslash host", "/\\evil.example"],
        ["a dot-segment host", "/..//evil.example"],
        ["a script URL", "javascript:alert(1)"],
        ["an API path", "/api/me/sessions"],
        ["the login page itself", "/auth/login"],
        ["another auth page", "/auth/register"],
        ["an auth page in other case", "/AUTH/Login?next=/x"],
        ["the bare /auth path", "/auth"],
        ["an encoded auth page", "/%61uth/login"],
        ["an undecodable path", "/%E0%A4%A"],
        // Review R1 (1.0.7): an emailed link's token must never travel as next.
        ["a password reset link", "/reset-password?token=secret"],
        ["an email verification link", "/verify-email?token=secret"],
        ["a reset link in other case with a trailing slash", "/Reset-Password/?token=secret"],
        ["an encoded reset link", "/%72eset-password?token=secret"],
    ])("goes home instead of %s", (_what, next) => {
        expect(afterLoginPath(next)).toBe("/");
    });

    it("lists every one-time link page (every noStore route), so no new one slips through", () => {
        const noStorePaths = routes.filter((r) => r.noStore).map((r) => r.path);
        expect(noStorePaths.length).toBeGreaterThan(0);
        expect([...noStorePaths].sort()).toEqual([...ONE_TIME_LINK_PAGES].sort());
    });
});

describe("loginUrl: the login page for a visitor sent there from a page", () => {
    it("carries the page (with its query) as next", () => {
        expect(loginUrl("/account/devices?tab=2")).toBe(`${LOGIN_PATH}?next=%2Faccount%2Fdevices%3Ftab%3D2`);
    });

    it("puts the reason first when there is one", () => {
        expect(loginUrl("/notes", "account_inactive")).toBe(`${LOGIN_PATH}?reason=account_inactive&next=%2Fnotes`);
    });

    it.each([["/"], ["https://evil.example"], ["/auth/register"], ["/api/me"], ["/reset-password?token=secret"]])(
        "leaves next out for a page login would not go back to: %s",
        (page) => {
            expect(loginUrl(page)).toBe(LOGIN_PATH);
            expect(loginUrl(page, "account_inactive")).toBe(`${LOGIN_PATH}?reason=account_inactive`);
        }
    );
});
