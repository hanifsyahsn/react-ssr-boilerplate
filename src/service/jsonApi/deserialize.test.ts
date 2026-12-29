import { describe, expect, it } from "vitest";
import { deserialize, deserializeMany, deserializeOne } from "./deserialize";
import type { JsonApiDocument } from "../../types/jsonApi";

// The contract's own example (docs/API.md "Response conventions").
const NOTE: JsonApiDocument = {
    data: {
        type: "notes",
        id: "1",
        attributes: { title: "Groceries", body: "milk, eggs" },
        relationships: { created_by: { data: { type: "users", id: "7" } } },
    },
    included: [{ type: "users", id: "7", attributes: { email: "jane@example.com", name: "Jane Doe" } }],
    links: { self: "/api/notes/1" },
};

describe("deserialize (AD-16)", () => {
    it("flattens a resource into id, type and its attributes, with a relationship resolved from included", () => {
        expect(deserializeOne(NOTE)).toEqual({
            id: "1",
            type: "notes",
            title: "Groceries",
            body: "milk, eggs",
            created_by: { id: "7", type: "users", email: "jane@example.com", name: "Jane Doe" },
        });
    });

    it("keeps a relationship that isn't in the document as an { id, type } stub", () => {
        const note = deserializeOne<Record<string, unknown>>({ ...NOTE, included: [] });
        expect(note.created_by).toEqual({ id: "7", type: "users" });
    });

    it("resolves a relationship to another primary resource (included never repeats primary data)", () => {
        const list = deserializeMany<Record<string, unknown>>({
            data: [
                { type: "users", id: "7", attributes: { name: "Jane" } },
                {
                    type: "notes",
                    id: "1",
                    attributes: { title: "x" },
                    relationships: { created_by: { data: { type: "users", id: "7" } } },
                },
            ],
        });
        expect(list.data[1].created_by).toEqual({ id: "7", type: "users", name: "Jane" });
    });

    it("turns a to-many relationship into a list, an empty one into [] and data: null into null", () => {
        const note = deserializeOne<Record<string, unknown>>({
            data: {
                type: "notes",
                id: "1",
                attributes: {},
                relationships: {
                    tags: {
                        data: [
                            { type: "tags", id: "a" },
                            { type: "tags", id: "b" },
                        ],
                    },
                    watchers: { data: [] },
                    parent: { data: null },
                },
            },
            included: [{ type: "tags", id: "a", attributes: { label: "home" } }],
        });
        expect(note.tags).toEqual([
            { id: "a", type: "tags", label: "home" },
            { id: "b", type: "tags" },
        ]);
        expect(note.watchers).toEqual([]);
        expect(note.parent).toBeNull();
    });

    it("leaves out a relationship that has only links or meta (nothing to resolve)", () => {
        const note = deserializeOne<Record<string, unknown>>({
            data: {
                type: "notes",
                id: "1",
                attributes: {},
                relationships: { history: { links: { related: "/api/notes/1/history" } } },
            },
        });
        expect(note).not.toHaveProperty("history");
    });

    it("never lets an attribute named id or type replace the resource's own", () => {
        const user = deserializeOne<Record<string, unknown>>({
            data: { type: "users", id: "7", attributes: { id: "evil", type: "admins", name: "Jane" } },
        });
        expect(user).toMatchObject({ id: "7", type: "users", name: "Jane" });
    });

    it("never lets a relationship named id or type replace the resource's own", () => {
        const user = deserializeOne<Record<string, unknown>>({
            data: {
                type: "users",
                id: "7",
                attributes: {},
                relationships: { id: { data: { type: "x", id: "1" } }, type: { data: null } },
            },
        });
        expect(user).toMatchObject({ id: "7", type: "users" });
    });

    it("returns a tree, never a cycle: a resource already resolved higher up the branch becomes a stub", () => {
        const user = deserializeOne<Record<string, Record<string, unknown>>>({
            data: {
                type: "users",
                id: "7",
                attributes: { name: "Jane" },
                relationships: { manager: { data: { type: "users", id: "8" } } },
            },
            included: [
                {
                    type: "users",
                    id: "8",
                    attributes: { name: "Max" },
                    relationships: { report: { data: { type: "users", id: "7" } } },
                },
            ],
        });
        expect(user.manager.report).toEqual({ id: "7", type: "users" });
        expect(() => JSON.stringify(user)).not.toThrow();
    });

    it("resolves the same included resource fully on two branches (only a loop is cut)", () => {
        const doc: JsonApiDocument = {
            data: [
                {
                    type: "notes",
                    id: "1",
                    attributes: {},
                    relationships: { created_by: { data: { type: "users", id: "7" } } },
                },
                {
                    type: "notes",
                    id: "2",
                    attributes: {},
                    relationships: { created_by: { data: { type: "users", id: "7" } } },
                },
            ],
            included: [{ type: "users", id: "7", attributes: { name: "Jane" } }],
        };
        const notes = deserializeMany<Record<string, unknown>>(doc).data;
        expect(notes.map((n) => n.created_by)).toEqual([
            { id: "7", type: "users", name: "Jane" },
            { id: "7", type: "users", name: "Jane" },
        ]);
    });

    it("never changes an object's prototype through a relationship or attribute named __proto__", () => {
        const doc = JSON.parse(
            '{"data":{"type":"x","id":"1","attributes":{"__proto__":{"polluted":true}},' +
                '"relationships":{"__proto__":{"data":{"type":"y","id":"2"}}}}}'
        );
        const result = deserializeOne<Record<string, unknown>>(doc);
        expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
        expect(({} as Record<string, unknown>).polluted).toBeUndefined();
        expect(Object.getOwnPropertyNames(result)).toContain("__proto__");
    });

    it("keeps a list's meta and links (paging) next to its data", () => {
        const page = deserializeMany({
            data: [],
            meta: { page: 1, page_size: 20, total: 0, total_page: 0 },
            links: { self: "/api/notes", next: null },
        });
        expect(page).toEqual({
            data: [],
            meta: { page: 1, page_size: 20, total: 0, total_page: 0 },
            links: { self: "/api/notes", next: null },
        });
    });

    it("gives null data for a meta-only document", () => {
        expect(deserialize({ meta: { message: "sent" } })).toEqual({
            data: null,
            meta: { message: "sent" },
            links: undefined,
        });
    });

    it("refuses a list where one resource is expected, and the other way round", () => {
        expect(() => deserializeOne({ data: [] })).toThrow("Expected a single JSON:API resource.");
        expect(() => deserializeOne({ meta: {} })).toThrow("Expected a single JSON:API resource.");
        expect(() => deserializeMany(NOTE)).toThrow("Expected a JSON:API resource collection.");
    });
});
