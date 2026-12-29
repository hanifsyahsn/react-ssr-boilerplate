import { describe, expect, it } from "vitest";
import { serialize } from "./serialize";

describe("serialize (AD-16)", () => {
    it("wraps a create's attributes in one resource object, without an id", () => {
        expect(serialize("notes", { title: "x" })).toEqual({ data: { type: "notes", attributes: { title: "x" } } });
    });

    it("adds the id for an update", () => {
        expect(serialize("notes", { title: "y" }, { id: "1" })).toEqual({
            data: { type: "notes", id: "1", attributes: { title: "y" } },
        });
    });

    it("sends only the type when there are no attributes", () => {
        expect(serialize("email-verification-requests")).toEqual({ data: { type: "email-verification-requests" } });
    });

    it("writes relationships as linkage", () => {
        expect(
            serialize("notes", {}, { relationships: { owner: { type: "users", id: "7" }, tags: [], parent: null } })
        ).toEqual({
            data: {
                type: "notes",
                attributes: {},
                relationships: {
                    owner: { data: { type: "users", id: "7" } },
                    tags: { data: [] },
                    parent: { data: null },
                },
            },
        });
    });
});
