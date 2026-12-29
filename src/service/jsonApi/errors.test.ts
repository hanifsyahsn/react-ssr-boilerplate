import { describe, expect, it } from "vitest";
import { AxiosError, AxiosHeaders, CanceledError } from "axios";
import { DEFAULT_ERROR_MESSAGE, JsonApiError, NetworkError, TimeoutError, toApiError } from "./errors";
import type { JsonApiErrorObject } from "../../types/jsonApi";

function answered(status: number, data: unknown, headers: Record<string, string> = {}): AxiosError {
    return new AxiosError(`Request failed with status code ${status}`, "ERR_BAD_RESPONSE", undefined, undefined, {
        status,
        statusText: "",
        headers,
        config: { headers: new AxiosHeaders() },
        data,
    });
}

const VALIDATION: JsonApiErrorObject[] = [
    {
        status: "422",
        code: "unprocessable_entity",
        title: "Unprocessable Entity",
        detail: "Name cannot be blank.",
        source: { pointer: "/data/attributes/name" },
    },
    {
        status: "422",
        code: "unprocessable_entity",
        title: "Unprocessable Entity",
        detail: "Email must be a valid email address.",
        source: { pointer: "/data/attributes/email" },
    },
    {
        status: "422",
        code: "unprocessable_entity",
        title: "Unprocessable Entity",
        detail: "Email is taken.",
        source: { pointer: "/data/attributes/email" },
    },
    {
        status: "422",
        code: "unprocessable_entity",
        title: "Unprocessable Entity",
        detail: "Item 3 needs a note.",
        source: { pointer: "/data/attributes/items/2/note" },
    },
    { status: "422", code: "unprocessable_entity", title: "Unprocessable Entity", detail: "You can't do that today." },
    {
        status: "422",
        code: "unprocessable_entity",
        title: "Unprocessable Entity",
        detail: "Bad sort.",
        source: { parameter: "sort" },
    },
];

describe("toApiError (AD-16)", () => {
    it("turns a backend error answer into a JsonApiError with the first error's detail, code and status", () => {
        const err = toApiError(
            answered(404, {
                errors: [
                    { status: "404", code: "not_found", title: "Not Found", detail: "We couldn't find that note." },
                ],
            })
        );
        expect(err).toBeInstanceOf(JsonApiError);
        expect(err).toMatchObject({ status: 404, code: "not_found", message: "We couldn't find that note." });
    });

    it("uses the title when there is no detail, else the caller's fallback, else a default", () => {
        expect(toApiError(answered(403, { errors: [{ status: "403", title: "Forbidden" }] })).message).toBe(
            "Forbidden"
        );
        expect(toApiError(answered(502, "Bad Gateway"), "Failed to save").message).toBe("Failed to save");
        expect(toApiError(answered(502, null)).message).toBe(DEFAULT_ERROR_MESSAGE);
    });

    it("adds the request id to a 5xx message so a report can be found in the server logs, but not to a 4xx", () => {
        const server = toApiError(
            answered(
                500,
                {
                    errors: [
                        {
                            status: "500",
                            code: "internal_error",
                            title: "Internal Server Error",
                            detail: "Something went wrong, please try again.",
                        },
                    ],
                },
                { "x-request-id": "3f2a9c1e" }
            )
        );
        expect(server.message).toBe("Something went wrong, please try again. (ref: 3f2a9c1e)");
        expect(server).toMatchObject({ requestId: "3f2a9c1e" });

        const client = toApiError(
            answered(
                404,
                { errors: [{ status: "404", title: "Not Found", detail: "Gone." }] },
                { "x-request-id": "abc" }
            )
        );
        expect(client.message).toBe("Gone.");
        expect(client).toMatchObject({ requestId: "abc" });
    });

    it("reads a 429's Retry-After in whole seconds and ignores any other form, an endless number included", () => {
        const body = { errors: [{ status: "429", code: "too_many_requests", title: "Too Many Requests" }] };
        expect(toApiError(answered(429, body, { "retry-after": "120" }))).toMatchObject({ retryAfterSeconds: 120 });
        expect(toApiError(answered(429, body, { "retry-after": " 7 " }))).toMatchObject({ retryAfterSeconds: 7 });
        for (const value of ["Wed, 21 Oct 2026 07:28:00 GMT", "0", "-5", "1.5", "", "9".repeat(400)]) {
            expect(toApiError(answered(429, body, { "retry-after": value })), value).toMatchObject({
                retryAfterSeconds: undefined,
            });
        }
    });

    it("says the server can't be reached when no answer came back", () => {
        const err = toApiError(new AxiosError("Network Error", "ERR_NETWORK"), "Failed to save");
        expect(err).toBeInstanceOf(NetworkError);
        expect(err.message).toBe("Can't reach the server. Please check your connection and try again.");
    });

    it("says the server took too long when the request timed out", () => {
        for (const code of ["ECONNABORTED", "ETIMEDOUT"]) {
            const err = toApiError(new AxiosError("timeout of 20ms exceeded", code));
            expect(err, code).toBeInstanceOf(TimeoutError);
            expect(err.message).toBe("The server took too long to answer. Please try again.");
        }
    });

    it("returns a cancelled request unchanged, so the caller can ignore it", () => {
        const cancelled = new CanceledError();
        expect(toApiError(cancelled)).toBe(cancelled);
    });

    it("returns its own errors and any other Error unchanged, and wraps a thrown non-Error", () => {
        const own = new NetworkError();
        const other = new TypeError("boom");
        expect(toApiError(own)).toBe(own);
        expect(toApiError(other)).toBe(other);
        expect(toApiError("weird")).toEqual(new Error("weird"));
    });
});

describe("JsonApiError form helpers", () => {
    const err = new JsonApiError(422, VALIDATION);

    it("gives one message per form field, the first one for a field with several, a nested pointer under its attribute", () => {
        expect(err.fieldErrors()).toEqual({
            name: "Name cannot be blank.",
            email: "Email must be a valid email address.",
            items: "Item 3 needs a note.",
        });
    });

    it("gives the messages not tied to a field for the alert above the form", () => {
        expect(err.otherMessages()).toEqual(["You can't do that today.", "Bad sort."]);
    });

    it("keeps a field whose name is also an Object property (constructor, toString, __proto__)", () => {
        const odd = new JsonApiError(
            422,
            ["constructor", "toString", "__proto__"].map((name) => ({
                status: "422",
                title: "Unprocessable Entity",
                detail: `${name} is wrong.`,
                source: { pointer: `/data/attributes/${name}` },
            }))
        );
        for (const fields of [odd.fieldErrors(), odd.pointerErrors()]) {
            expect(Object.getOwnPropertyNames(fields)).toEqual(["constructor", "toString", "__proto__"]);
            expect(fields.constructor).toBe("constructor is wrong.");
            expect(Object.getPrototypeOf(fields)).toBe(Object.prototype);
        }
    });

    it("falls back to the title for a field error without a detail", () => {
        const bare = new JsonApiError(422, [
            { status: "422", title: "Unprocessable Entity", source: { pointer: "/data/attributes/name" } },
        ]);
        expect(bare.fieldErrors()).toEqual({ name: "Unprocessable Entity" });
        expect(new JsonApiError(422, [{ status: "422", title: "Unprocessable Entity" }]).otherMessages()).toEqual([
            "Unprocessable Entity",
        ]);
    });
    it("keys messages by their whole attribute path, so every row's message keeps its row and field", () => {
        const rows = new JsonApiError(422, [
            {
                status: "422",
                title: "Unprocessable Entity",
                detail: "Pick the PIC.",
                source: { pointer: "/data/attributes/rows/0/pic_user_id" },
            },
            {
                status: "422",
                title: "Unprocessable Entity",
                detail: "Pick the due date.",
                source: { pointer: "/data/attributes/rows/2/due_date" },
            },
            {
                status: "422",
                title: "Unprocessable Entity",
                detail: "Second message, same field.",
                source: { pointer: "/data/attributes/rows/2/due_date" },
            },
            {
                status: "422",
                title: "Unprocessable Entity",
                detail: "Name it.",
                source: { pointer: "/data/attributes/name" },
            },
            { status: "422", title: "Unprocessable Entity", source: { pointer: "/data/attributes/a~1b/c~0d" } },
            { status: "422", title: "Unprocessable Entity", detail: "Not a field.", source: { parameter: "sort" } },
        ]);
        expect(rows.pointerErrors()).toEqual({
            "rows/0/pic_user_id": "Pick the PIC.",
            "rows/2/due_date": "Pick the due date.",
            name: "Name it.",
            "a/b/c~d": "Unprocessable Entity",
        });
        expect(rows.fieldErrors()).toEqual({ rows: "Pick the PIC.", name: "Name it.", "a~1b": "Unprocessable Entity" });
    });

    it("undoes an escaped name once: `~01` is the name `~1`, not a slash", () => {
        const escaped = new JsonApiError(422, [
            { status: "422", title: "Wrong.", source: { pointer: "/data/attributes/a~01b" } },
        ]);
        expect(escaped.pointerErrors()).toEqual({ "a~1b": "Wrong." });
    });
});
