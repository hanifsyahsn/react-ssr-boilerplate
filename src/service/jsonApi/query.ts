import type { JsonApiQuery } from "../../types/jsonApi";

const isEmpty = (value: unknown) =>
    value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);

/**
 * Builds a JSON:API query string (AD-16), e.g.
 *   { include: ["created_by"], fields: { notes: ["title"] }, sort: "-created_at", filter: { q: "egg" }, page: { size: 10 } }
 *   → include=created_by&fields[notes]=title&sort=-created_at&filter[q]=egg&page[size]=10
 * (brackets and commas are percent-encoded; the backend decodes them). Empty filters are left out, because the
 * backend reads `filter[q]=` as a filter on the empty string; `include: []` is kept as `include=` (expand nothing).
 */
export function buildQuery(query: JsonApiQuery = {}): string {
    const params = new URLSearchParams();
    if (query.include) params.set("include", query.include.join(","));
    for (const [type, names] of Object.entries(query.fields ?? {})) params.set(`fields[${type}]`, names.join(","));
    if (!isEmpty(query.sort)) params.set("sort", Array.isArray(query.sort) ? query.sort.join(",") : String(query.sort));
    for (const [name, value] of Object.entries(query.filter ?? {})) {
        if (!isEmpty(value)) params.set(`filter[${name}]`, Array.isArray(value) ? value.join(",") : String(value));
    }
    if (query.page?.number !== undefined) params.set("page[number]", String(query.page.number));
    if (query.page?.size !== undefined) params.set("page[size]", String(query.page.size));
    return params.toString();
}

/** `url` with the query appended (after an existing `?` with `&`). */
export function withQuery(url: string, query?: JsonApiQuery): string {
    const qs = buildQuery(query);
    if (!qs) return url;
    return `${url}${url.includes("?") ? "&" : "?"}${qs}`;
}
