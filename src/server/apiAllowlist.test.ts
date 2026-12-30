// @vitest-environment node
import { describe, expect, it } from "vitest";
import { apiAllowlist, apiTimeouts } from "./apiAllowlist";

// The matcher a derived repo relies on when it adds its own entries (AD-17).
// The proxy wiring and the app's own list are tested in app.test.ts.
const allowed = apiAllowlist([
    { method: "GET", path: "/api/notes" },
    { method: "GET", path: "/api/notes/:id" },
    { method: "PATCH", path: "/api/notes/:id" },
    { method: "POST", path: "/api/imports" },
]);

describe("an endpoint's own limit", () => {
    const limitOf = apiTimeouts([
        { method: "GET", path: "/api/notes" },
        { method: "GET", path: "/api/notes/:id/pdf", timeoutMs: 70_000 },
    ]);

    it.each([
        ["the endpoint that names one", "GET", "/api/notes/7/pdf", 70_000],
        ["HEAD on it", "HEAD", "/api/notes/7/pdf", 70_000],
        ["another method on its path", "POST", "/api/notes/7/pdf", undefined],
        ["an endpoint that names none", "GET", "/api/notes", undefined],
        ["a path that isn't listed", "GET", "/api/other", undefined],
    ])("%s", (_which, method, path, limit) => {
        expect(limitOf(method, path)).toBe(limit);
    });
});

describe("apiAllowlist (AD-17)", () => {
    it("allows a listed method + path, with any value in a :param segment", () => {
        expect(allowed("GET", "/api/notes")).toBe(true);
        expect(allowed("GET", "/api/notes/42")).toBe(true);
        expect(allowed("PATCH", "/api/notes/abc-123")).toBe(true);
    });

    it("allows HEAD wherever GET is, and nothing else for free", () => {
        expect(allowed("HEAD", "/api/notes/42")).toBe(true);
        expect(allowed("DELETE", "/api/notes/42")).toBe(false);
        expect(allowed("POST", "/api/notes")).toBe(false);
        expect(allowed("OPTIONS", "/api/notes")).toBe(false);
    });

    it("refuses HEAD on a path listed for another method only", () => {
        expect(allowed("POST", "/api/imports")).toBe(true);
        expect(allowed("HEAD", "/api/imports")).toBe(false);
    });

    it("refuses a :param that is a dot segment (raw or encoded) or an undecodable path", () => {
        expect(allowed("GET", "/api/notes/..")).toBe(false);
        expect(allowed("GET", "/api/notes/.")).toBe(false);
        expect(allowed("GET", "/api/notes/%2e%2e")).toBe(false);
        expect(allowed("GET", "/api/notes/%2E")).toBe(false);
        expect(allowed("GET", "/api/notes/%E0%A4%A")).toBe(false);
        expect(allowed("GET", "/api/notes/v1.2")).toBe(true); // a dot inside a value is fine
    });

    it("refuses a :param that would span more segments than listed", () => {
        expect(allowed("GET", "/api/notes/42/attachments")).toBe(false);
        expect(allowed("GET", "/api/notes/42%2Fattachments")).toBe(false);
        expect(allowed("GET", "/api/notes/42%5cattachments")).toBe(false);
        expect(allowed("GET", "/api/notes/42\\attachments")).toBe(false);
    });

    it("matches the exact spelling only: no trailing slash, case-sensitive, no encoded variant", () => {
        expect(allowed("GET", "/api/notes/")).toBe(false);
        expect(allowed("GET", "/api/Notes")).toBe(false);
        expect(allowed("GET", "/api/%6Eotes")).toBe(false);
    });

    it("refuses everything when the list is empty", () => {
        expect(apiAllowlist([])("GET", "/api/me")).toBe(false);
    });
});
