import type { JsonApiLinkage } from "../../types/jsonApi";

export interface JsonApiRequestDocument<TAttributes> {
    data: {
        type: string;
        id?: string;
        attributes?: TAttributes;
        relationships?: Record<string, { data: JsonApiLinkage }>;
    };
}

/**
 * The request document for a POST / PATCH (AD-16): one resource object under `data`.
 *   serialize("notes", { title: "x" }, { id: "1" }) → { data: { type: "notes", id: "1", attributes: { title: "x" } } }
 * `id` only for an update (it must match the URL; a create with an id is refused). `attributes` may be left out
 * (e.g. `{ data: { type: "email-verification-requests" } }`). Send only the attributes the endpoint takes:
 * any other one is a 403.
 */
export function serialize<TAttributes extends object>(
    type: string,
    attributes?: TAttributes,
    options: { id?: string; relationships?: Record<string, JsonApiLinkage> } = {}
): JsonApiRequestDocument<TAttributes> {
    const document: JsonApiRequestDocument<TAttributes> = { data: { type } };
    if (options.id !== undefined) document.data.id = options.id;
    if (attributes !== undefined) document.data.attributes = attributes;
    if (options.relationships) {
        document.data.relationships = Object.fromEntries(
            Object.entries(options.relationships).map(([name, data]) => [name, { data }])
        );
    }
    return document;
}
