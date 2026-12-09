import type { JsonApiDocument, JsonApiLinks, JsonApiResource, JsonApiResourceIdentifier } from "../../types/jsonApi";

/** A resource as plain data: `{ id, type, ...attributes, <relationship>: <resolved resource(s)> }`. */
export type Resource = { id: string; type: string } & Record<string, unknown>;

export interface DeserializedDocument<T> {
    data: T;
    meta?: Record<string, unknown>;
    links?: JsonApiLinks;
}

const keyOf = (r: JsonApiResourceIdentifier) => `${r.type}:${r.id}`;

/** Own data property, also for a name like `__proto__` (a plain assignment would replace the prototype). */
function put(target: Record<string, unknown>, name: string, value: unknown): void {
    Object.defineProperty(target, name, { value, enumerable: true, writable: true, configurable: true });
}

/**
 * Turns a JSON:API document into plain objects (AD-16):
 *   { type, id, attributes: { a }, relationships: { b: { data: { type, id } } } }
 *   → { id, type, a, b: { ...that resource, resolved from `included` or the primary data } }
 *
 * - `id` / `type` always come from the resource, never from an attribute or relationship of the same name.
 * - A relationship that isn't in the document (linkage only) stays an `{ id, type }` stub; one with no
 *   `data` (links / meta only) is left out; `data: null` becomes `null`.
 * - The result is always a tree, never cyclic: a resource already being resolved higher up the same branch
 *   is an `{ id, type }` stub. So it is safe for Redux and for the SSR state dump.
 * Pages never walk `included` themselves.
 */
export function deserialize<T>(document: JsonApiDocument<unknown>): DeserializedDocument<T> {
    const primary = document.data;
    const primaryList = Array.isArray(primary) ? primary : primary ? [primary] : [];
    const index = new Map<string, JsonApiResource>();
    for (const resource of [...primaryList, ...(document.included ?? [])]) index.set(keyOf(resource), resource);

    const resolve = (identifier: JsonApiResourceIdentifier, ancestors: ReadonlySet<string>): Resource => {
        const key = keyOf(identifier);
        const resource = index.get(key);
        if (!resource || ancestors.has(key)) return { id: identifier.id, type: identifier.type };

        const path = new Set(ancestors).add(key);
        const result: Record<string, unknown> = {};
        for (const [name, value] of Object.entries(resource.attributes ?? {})) put(result, name, value);
        for (const [name, relationship] of Object.entries(resource.relationships ?? {})) {
            const linkage = relationship?.data;
            if (linkage === undefined) continue;
            put(
                result,
                name,
                Array.isArray(linkage) ? linkage.map((item) => resolve(item, path)) : linkage && resolve(linkage, path)
            );
        }
        // Last, so neither an attribute nor a relationship named id / type can replace them.
        put(result, "id", resource.id);
        put(result, "type", resource.type);
        return result as Resource;
    };

    const data = Array.isArray(primary)
        ? primary.map((item) => resolve(item, new Set()))
        : primary
          ? resolve(primary, new Set())
          : null;
    return { data: data as T, meta: document.meta as Record<string, unknown> | undefined, links: document.links };
}

/** One resource (`GET /things/1`, a create). Throws when the document holds a list or nothing. */
export function deserializeOne<T>(document: JsonApiDocument<unknown>): T {
    if (!document.data || Array.isArray(document.data)) throw new Error("Expected a single JSON:API resource.");
    return deserialize<T>(document).data;
}

/** A collection; `meta` holds the paging (`JsonApiPageMeta`) and `links` the page links. Throws on a single resource. */
export function deserializeMany<T>(document: JsonApiDocument<unknown>): DeserializedDocument<T[]> {
    if (!Array.isArray(document.data)) throw new Error("Expected a JSON:API resource collection.");
    return deserialize<T[]>(document);
}
