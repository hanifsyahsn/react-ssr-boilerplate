import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll } from "vitest";
import type { JsonApiErrorResponse } from "../types/auth";
import { TEST_USER } from "./render";

// Fake backend for client-side tests, following the backend's session contract
// (its docs/API.md): JSON:API bodies, 401s with a `code`, `GET /api/me`.
export const API = "http://localhost:3000/api";

export const apiError = (status: number, code: string, detail = "", title = "Unauthorized") =>
    HttpResponse.json<JsonApiErrorResponse>({ errors: [{ status: String(status), code, title, detail }] }, { status });

export const userDocument = () => ({
    data: {
        type: "users",
        id: TEST_USER.id,
        attributes: { email: TEST_USER.email, name: TEST_USER.name, role: TEST_USER.role },
    },
});

export const meResponse = () => HttpResponse.json(userDocument());

export const defaultHandlers = [
    http.post(`${API}/auth/login`, async ({ request }) => {
        const body = (await request.json()) as { data?: { attributes?: { email?: string; password?: string } } };
        const { email, password } = body.data?.attributes ?? {};
        if (email === "demo@example.com" && password === "password123") {
            return HttpResponse.json(userDocument());
        }
        return apiError(401, "unauthorized", "The email or password is incorrect.");
    }),
    http.get(`${API}/me`, () => meResponse()),
    http.post(`${API}/auth/refresh`, () => HttpResponse.json({ meta: {} })),
    http.post(`${API}/auth/logout`, () => new HttpResponse(null, { status: 204 })),
];

export const server = setupServer(...defaultHandlers);

/** Call at the top level of a test file that talks to the API. */
export function setupMswServer() {
    beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
    afterEach(() => server.resetHandlers());
    afterAll(() => server.close());
}
