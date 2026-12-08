// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { EXPIRED_ACCESS, VALID_ACCESS, preloadedState, testApp } from "../test/testApp";

// Server contract for pages, tested with purpose-built routes (src/test/fixtureRoutes.tsx)
// instead of the real route table: context.url redirects, crashing pages, protected pages.

vi.mock("../routes", () => import("../test/fixtureRoutes"));

/** The marker the resume route sets: the next page whose token is still rejected renders CHECKING. */
const RESUMED = "app-resumed=1";

describe("SSR page contract", () => {
    it("answers with a temporary 302 to context.url when a page sets it during render", async () => {
        const res = await request(testApp()).get("/moved");
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe("/new-home");
    });

    it("answers 500 without leaking details when a page throws while rendering", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const res = await request(testApp()).get("/crash");
        expect(res.status).toBe(500);
        expect(res.text).toBe("Internal Server Error");
        expect(error).toHaveBeenCalled();
    });

    it("keeps the security headers (AD-27) on the 500 of a page that throws, and a protected page's 302", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        for (const path of ["/crash", "/secret"]) {
            const res = await request(testApp()).get(path);
            expect(res.status, path).toBe(path === "/crash" ? 500 : 302);
            expect(res.headers["x-frame-options"], path).toBe("DENY");
            expect(res.headers["content-security-policy"], path).toBe("frame-ancestors 'none'");
            expect(res.headers["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
            expect(res.headers["x-content-type-options"], path).toBe("nosniff");
            expect(res.headers["permissions-policy"], path).toBe("geolocation=(), microphone=(), camera=()");
        }
    });

    it("answers 500 when a page's fetchData throws", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const res = await request(testApp()).get("/broken-data");
        expect(res.status).toBe(500);
    });

    it("renders a protected page for a logged-in visitor", async () => {
        const res = await request(testApp()).get("/secret").set("Cookie", VALID_ACCESS);
        expect(res.status).toBe(200);
        expect(res.text).toContain("secret page");
    });

    it("redirects a logged-out visitor of a protected page to /auth/login with a 302, before rendering", async () => {
        const res = await request(testApp()).get("/secret");
        expect(res.status).toBe(302); // not 301: browsers would cache it and keep bouncing after login
        expect(res.headers.location).toBe("/auth/login");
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

    it("falls back to the * route when nothing else matches", async () => {
        const res = await request(testApp()).get("/zzz");
        expect(res.status).toBe(200);
        expect(res.text).toContain("fallback");
    });
});
