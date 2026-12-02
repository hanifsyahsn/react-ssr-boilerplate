import { describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { fetchMe, login, logout } from "./authApi";
import { API, apiError, server, setupMswServer, userDocument } from "../test/mswServer";
import { TEST_USER } from "../test/render";

setupMswServer();

describe("authApi.login", () => {
    it("posts the credentials as a JSON:API sessions document and returns the account", async () => {
        let body: unknown;
        server.use(
            http.post(`${API}/auth/login`, async ({ request }) => {
                body = await request.json();
                return HttpResponse.json(userDocument());
            })
        );

        await expect(login({ email: "a@b.c", password: "pw" })).resolves.toEqual(TEST_USER);
        expect(body).toEqual({ data: { type: "sessions", attributes: { email: "a@b.c", password: "pw" } } });
    });

    it("throws the API's error detail on failure", async () => {
        await expect(login({ email: "bad", password: "bad" })).rejects.toThrow("The email or password is incorrect.");
    });

    it("throws the API's error title when the error has no detail", async () => {
        server.use(
            http.post(`${API}/auth/login`, () =>
                HttpResponse.json({ errors: [{ status: "429", title: "Too Many Requests" }] }, { status: 429 })
            )
        );
        await expect(login({ email: "a", password: "b" })).rejects.toThrow("Too Many Requests");
    });

    it("throws a generic message when the error body is not JSON:API", async () => {
        server.use(http.post(`${API}/auth/login`, () => new HttpResponse("oops", { status: 500 })));
        await expect(login({ email: "a", password: "b" })).rejects.toThrow("Failed to log in");
    });

    it("throws a generic message on a network error", async () => {
        server.use(http.post(`${API}/auth/login`, () => HttpResponse.error()));
        await expect(login({ email: "a", password: "b" })).rejects.toThrow("Failed to log in");
    });
});

describe("authApi.fetchMe", () => {
    it("reads GET /api/me and flattens the JSON:API user (with its live role) into a User", async () => {
        await expect(fetchMe()).resolves.toEqual(TEST_USER);
    });

    it("throws a generic message when the user cannot be loaded", async () => {
        server.use(http.get(`${API}/me`, () => new HttpResponse(null, { status: 500 })));
        await expect(fetchMe()).rejects.toThrow("Failed to load current user");
    });

    it("throws the API's detail when the session is gone", async () => {
        server.use(http.get(`${API}/me`, () => apiError(401, "session_ended", "Your session has ended.")));
        await expect(fetchMe()).rejects.toThrow("Your session has ended.");
    });
});

describe("authApi.logout", () => {
    it("resolves on the backend's 204", async () => {
        await expect(logout()).resolves.toBeUndefined();
    });

    it("throws a generic message when logout fails", async () => {
        server.use(http.post(`${API}/auth/logout`, () => new HttpResponse(null, { status: 503 })));
        await expect(logout()).rejects.toThrow("Failed to log out");
    });
});
