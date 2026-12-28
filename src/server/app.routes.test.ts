// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { EXPIRED_ACCESS, VALID_ACCESS, preloadedState, testApp } from "../test/testApp";
import { MAX_PAGE_PATH_LENGTH } from "./app";
import { ERROR_MESSAGE, ERROR_TITLE } from "../components/error-screen/errorText";
import pkg from "../../package.json";

// Server contract for pages, tested with purpose-built routes (src/test/fixtureRoutes.tsx)
// instead of the real route table: context.url redirects, crashing pages, protected pages.

vi.mock("../routes", () => import("../test/fixtureRoutes"));

/** The marker the resume route sets: the next page whose token is still rejected renders CHECKING. */
const RESUMED = "app-resumed=1";

describe("SSR page contract", () => {
    it("renders the package.json version into the page footer on the server (AD-13)", async () => {
        const res = await request(testApp()).get("/");
        expect(res.status).toBe(200);
        // React puts a <!-- --> between "Version " and the value; the browser sees one text.
        expect(res.text.replace(/<!-- -->/g, "")).toContain(`<footer>Version ${pkg.version}</footer>`);
    });

    it("names the page's language on a page and on the 500 page, so a screen reader pronounces it right (WCAG 3.1.1)", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const answers = await Promise.all(["/", "/crash"].map((path) => request(testApp()).get(path)));
        expect(answers.map((res) => res.status)).toEqual([200, 500]);
        for (const res of answers) expect(res.text).toMatch(/^<!DOCTYPE html>\s*<html lang="en">/);
    });

    it("answers with a temporary 302 to context.url when a page sets it during render", async () => {
        const res = await request(testApp()).get("/moved");
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe("/new-home");
    });

    it("answers a page that throws while rendering with the 500 error page: fixed text, uncached, never the error (AD-28)", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const res = await request(testApp()).get("/crash");

        expect(res.status).toBe(500);
        expect(res.headers["content-type"]).toBe("text/html; charset=utf-8");
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.text).toMatch(/^<!DOCTYPE html>/);
        expect(res.text).toContain(`<h1>${ERROR_TITLE}</h1>`);
        expect(res.text).toContain(ERROR_MESSAGE);
        expect(res.text).toContain('<a href="">Reload</a>'); // reloads this same URL, no script needed
        expect(res.text).toContain('<meta name="robots" content="noindex" />'); // a crash never lands in a search index
        expect(res.text).not.toContain("render exploded");
        expect(res.text).not.toMatch(/\bat \S+ \(/); // no stack frame
    });

    it("makes the 500 page self-contained: inline CSS, no bundle, no state, no script (AD-28)", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const res = await request(testApp()).get("/crash");

        expect(res.text).toMatch(/<style nonce="[^"]+">/);
        expect(res.text).not.toContain("<script");
        expect(res.text).not.toContain("<link");
        expect(res.text).not.toContain("/_app/");
        expect(res.text).not.toContain("__PRELOADED_STATE__");
        expect(res.text).not.toContain("server-loader");
    });

    it("sends the page policy with the 500 page, whose inline style carries its nonce (AD-40)", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const res = await request(testApp()).get("/crash");

        const nonce = /<style nonce="([^"]+)">/.exec(res.text)?.[1];
        expect(nonce).toBeTruthy();
        expect(res.headers["content-security-policy"]).toContain(`style-src 'self' 'nonce-${nonce}'`);
        expect(res.headers["content-security-policy-report-only"]).toBeUndefined();
        expect(res.text).not.toMatch(/<[a-z][^>]*\s(on[a-z]+|style)=/i);
    });

    it("only reports on the 500 page with cspReportOnly, where framing stays forbidden (AD-40)", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const res = await request(testApp({ cspReportOnly: true })).get("/crash");

        expect(res.status).toBe(500);
        const nonce = /<style nonce="([^"]+)">/.exec(res.text)?.[1];
        expect(nonce).toBeTruthy();
        expect(res.headers["content-security-policy-report-only"]).toContain(`style-src 'self' 'nonce-${nonce}'`);
        expect(res.headers["content-security-policy"]).toBe("frame-ancestors 'none'");
    });

    it("logs method, path and the error of a failed render on the server, never the query (AD-28)", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        await request(testApp()).get("/crash?token=abc123&next=%2Fsecret");

        expect(error).toHaveBeenCalledWith("[ssr] 500 GET /crash", expect.objectContaining({ message: "render exploded" }));
        expect(JSON.stringify(error.mock.calls)).not.toContain("abc123");
    });

    it("answers no-store on the 500 page of a signed-in visitor too, not the page's cache header", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const res = await request(testApp()).get("/crash").set("Cookie", VALID_ACCESS);

        expect(res.status).toBe(500);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.text).toContain(ERROR_TITLE);
    });

    it("keeps the security headers (AD-27) on the 500 of a page that throws, and a protected page's 302", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        for (const path of ["/crash", "/secret"]) {
            const res = await request(testApp()).get(path);
            expect(res.status, path).toBe(path === "/crash" ? 500 : 302);
            expect(res.headers["x-frame-options"], path).toBe("DENY");
            const csp = res.headers["content-security-policy"];
            // The 500 is a page: its whole policy (AD-40) holds the same rule as one of its directives.
            if (path === "/crash") expect(csp?.split("; ")).toContain("frame-ancestors 'none'");
            else expect(csp).toBe("frame-ancestors 'none'");
            expect(res.headers["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
            expect(res.headers["x-content-type-options"], path).toBe("nosniff");
            expect(res.headers["permissions-policy"], path).toBe("geolocation=(), microphone=(), camera=()");
        }
    });

    it("answers the same 500 error page, and logs it, when a page's fetchData throws (AD-28)", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const res = await request(testApp()).get("/broken-data");

        expect(res.status).toBe(500);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.text).toContain(ERROR_TITLE);
        expect(res.text).not.toContain("fetchData exploded");
        expect(error).toHaveBeenCalledWith(
            "[ssr] 500 GET /broken-data",
            expect.objectContaining({ message: "fetchData exploded" })
        );
    });

    it("renders a protected page for a logged-in visitor", async () => {
        const res = await request(testApp()).get("/secret").set("Cookie", VALID_ACCESS);
        expect(res.status).toBe(200);
        expect(res.text).toContain("secret page");
    });

    it("redirects a logged-out visitor of a protected page to /auth/login with a 302, before rendering", async () => {
        const res = await request(testApp()).get("/secret");
        expect(res.status).toBe(302); // not 301: browsers would cache it and keep bouncing after login
        expect(res.headers.location).toBe("/auth/login?next=%2Fsecret");
        expect(res.text).not.toContain("secret page");
    });

    it("sends a protected page with an expired access token to the server-side resume first, not to login", async () => {
        const res = await request(testApp()).get("/secret").set("Accept", "text/html").set("Cookie", EXPIRED_ACCESS);
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe("/api/auth/resume?next=%2Fsecret");
    });

    it("renders a protected page (no redirect) while the session is CHECKING right after a resume: the browser decides", async () => {
        const res = await request(testApp())
            .get("/secret")
            .set("Accept", "text/html")
            .set("Cookie", `${EXPIRED_ACCESS}; ${RESUMED}`);
        expect(res.status).toBe(200);
        expect(preloadedState(res.text).data.auth.status).toBe("CHECKING");
        expect(res.text).not.toContain("secret page"); // PrivateRoute renders nothing until the check is done
    });

    it("does not load a protected page's server data while the session is CHECKING (a forged cookie gets there too)", async () => {
        const res = await request(testApp())
            .get("/secret-data")
            .set("Accept", "text/html")
            .set("Cookie", `${EXPIRED_ACCESS}; ${RESUMED}`);
        expect(res.status).toBe(200);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(preloadedState(res.text).data.about).toEqual({});
        expect(res.text).not.toContain("confidential");
    });

    it("does not redirect or load a protected page's server data for a non-HTML request with an expired access token", async () => {
        const res = await request(testApp()).get("/secret-data").set("Accept", "*/*").set("Cookie", EXPIRED_ACCESS);
        expect(res.status).toBe(200);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(preloadedState(res.text).data.about).toEqual({});
        expect(res.text).not.toContain("confidential");
    });

    it("loads a protected page's server data for a confirmed user", async () => {
        const res = await request(testApp()).get("/secret-data").set("Cookie", VALID_ACCESS);
        expect(preloadedState(res.text).data.about).toEqual({ salary: "confidential" });
    });

    it("matches the route for a percent-encoded path, like React Router does on the client", async () => {
        const res = await request(testApp()).get("/caf%C3%A9");
        expect(res.status).toBe(200);
        expect(res.text).toContain("cafe page");
        expect(preloadedState(res.text).data.about).toEqual({ matched: "café" }); // its fetchData ran
    });

    it("does not crash on a malformed percent-encoding and falls back to the * route", async () => {
        const res = await request(testApp()).get("/%E0%A4%A");
        expect(res.status).toBe(200);
        expect(res.text).toContain("fallback");
    });

    // Whatever spelling React Router accepts for a page, the server's rules for that page have to hold.
    it.each(["/secret/", "/secret//", "/secret///", "/SECRET", "/%73ecret//"])("sends a guest to login from a protected page spelled %s", async (path) => {
        const res = await request(testApp()).get(path);
        expect(res.status).toBe(302);
        expect(res.headers.location).toMatch(/^\/auth\/login\?next=/);
        expect(res.text).not.toContain("secret page");
    });

    it.each(["/one-time//?token=t", "/ONE-TIME?token=t"])("never lets a one-time link page be stored when it is spelled %s", async (path) => {
        const res = await request(testApp()).get(path);
        expect(res.text).toContain("one-time page");
        expect(res.headers["cache-control"]).toBe("no-store");
    });

    it("loads a page's data also with extra slashes at the end", async () => {
        const res = await request(testApp()).get("/caf%C3%A9//");
        expect(res.text).toContain("cafe page");
        expect(preloadedState(res.text).data.about).toEqual({ matched: "café" });
    });

    it("falls back to the * route when nothing else matches", async () => {
        const res = await request(testApp()).get("/zzz");
        expect(res.status).toBe(200);
        expect(res.text).toContain("fallback");
    });
});

// The page handler refuses an over-long path before any session check or route matching (1.0.11).
describe("SSR page path length guard", () => {
    const pathOfLength = (length: number) => `/${"x".repeat(length - 1)}`;

    it("answers 414 to a page path longer than the limit, without rendering the app", async () => {
        const res = await request(testApp()).get(pathOfLength(MAX_PAGE_PATH_LENGTH + 1));
        expect(res.status).toBe(414);
        expect(res.headers["content-type"]).toBe("text/plain; charset=utf-8");
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.text).toBe("URI Too Long");
        expect(res.text).not.toContain("__PRELOADED_STATE__");
    });

    it("still renders a page path of exactly the limit", async () => {
        const res = await request(testApp()).get(pathOfLength(MAX_PAGE_PATH_LENGTH));
        expect(res.status).toBe(200);
        expect(res.text).toContain("fallback");
    });

    it("refuses a long run of slashes with 414 instead of handing it to route matching", async () => {
        const res = await request(testApp()).get(`/${"/".repeat(15000)}x`);
        expect(res.status).toBe(414);
    });

    it("checks the length before the session: an expired sign-in on an over-long path gets 414, not a resume redirect", async () => {
        const res = await request(testApp())
            .get(pathOfLength(MAX_PAGE_PATH_LENGTH + 1))
            .set("Accept", "text/html")
            .set("Cookie", EXPIRED_ACCESS);
        expect(res.status).toBe(414);
        expect(res.headers.location).toBeUndefined();
    });

    it("counts the path only: a short path with a long query still renders", async () => {
        const res = await request(testApp()).get(`/zzz?q=${"a".repeat(MAX_PAGE_PATH_LENGTH * 2)}`);
        expect(res.status).toBe(200);
        expect(res.text).toContain("fallback");
    });

    it("leaves /api paths to the API handler: an over-long /api path still gets the JSON:API 404", async () => {
        const res = await request(testApp()).get(`/api/${"x".repeat(MAX_PAGE_PATH_LENGTH)}`);
        expect(res.status).toBe(404);
        expect(res.headers["content-type"]).toContain("application/vnd.api+json");
    });
});
