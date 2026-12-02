import { describe, expect, it } from "vitest";
import { AxiosError, AxiosHeaders } from "axios";
import { firstApiError } from "./session";

describe("firstApiError", () => {
    it("reads the first JSON:API error of a failed API call", () => {
        const err = new AxiosError("401", "ERR_BAD_REQUEST", undefined, undefined, {
            status: 401,
            statusText: "Unauthorized",
            headers: {},
            config: { headers: new AxiosHeaders() },
            data: { errors: [{ status: "401", code: "session_ended", title: "Unauthorized" }] },
        });
        expect(firstApiError(err)).toEqual({ status: "401", code: "session_ended", title: "Unauthorized" });
    });

    it("finds nothing in an error that isn't an API call (so callers fall back to their own message)", () => {
        expect(firstApiError(new Error("boom"))).toBeUndefined();
    });
});
