import { describe, expect, it } from "vitest";
import { buildQuery, withQuery } from "./query";

const decoded = (qs: string) => decodeURIComponent(qs);

describe("buildQuery (AD-16)", () => {
    it("writes include, fields, sort, filter and page the JSON:API way", () => {
        const qs = buildQuery({
            include: ["created_by"],
            fields: { notes: ["title", "body"], users: ["name"] },
            sort: "-created_at",
            filter: { q: "egg" },
            page: { number: 2, size: 10 },
        });
        expect(decoded(qs)).toBe(
            "include=created_by&fields[notes]=title,body&fields[users]=name&sort=-created_at&filter[q]=egg&page[number]=2&page[size]=10"
        );
    });

    it("sends include= for an empty include list (expand nothing) and leaves include out when not given (the endpoint's default)", () => {
        expect(buildQuery({ include: [] })).toBe("include=");
        expect(buildQuery({})).toBe("");
    });

    it("leaves out empty filters, so the backend never filters on an empty string", () => {
        expect(buildQuery({ filter: { q: "", status: undefined, owner: null, tags: [] } })).toBe("");
    });

    it("joins list values with commas and writes numbers and booleans as text", () => {
        expect(decoded(buildQuery({ filter: { ids: [1, 2], is_active: false }, sort: ["title", "-id"] }))).toBe(
            "sort=title,-id&filter[ids]=1,2&filter[is_active]=false"
        );
    });

    it("percent-encodes a filter value, so a & or = in it can't add parameters", () => {
        const qs = buildQuery({ filter: { q: "a&page[size]=1000" } });
        expect(new URLSearchParams(qs).get("filter[q]")).toBe("a&page[size]=1000");
        expect(new URLSearchParams(qs).get("page[size]")).toBeNull();
    });
});

describe("withQuery", () => {
    it("appends the query with ? or, after an existing query, with &", () => {
        expect(withQuery("/notes", { page: { size: 5 } })).toBe("/notes?page%5Bsize%5D=5");
        expect(withQuery("/notes?x=1", { page: { size: 5 } })).toBe("/notes?x=1&page%5Bsize%5D=5");
    });

    it("leaves the URL alone when there is nothing to add", () => {
        expect(withQuery("/notes")).toBe("/notes");
    });
});
