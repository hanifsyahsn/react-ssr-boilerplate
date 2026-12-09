// JSON:API 1.1 document shapes as the backend sends and takes them (its docs/API.md:
// "Response conventions", "Request documents", "Query parameters"). AD-16.

export interface JsonApiResourceIdentifier {
    type: string;
    /** Ids are always strings. */
    id: string;
}

export type JsonApiLinkage = JsonApiResourceIdentifier | JsonApiResourceIdentifier[] | null;

export interface JsonApiRelationship {
    /** Missing when the relationship has links / meta only (nothing to resolve). */
    data?: JsonApiLinkage;
    links?: JsonApiLinks;
    meta?: Record<string, unknown>;
}

export interface JsonApiResource<TAttributes = Record<string, unknown>> extends JsonApiResourceIdentifier {
    attributes: TAttributes;
    relationships?: Record<string, JsonApiRelationship>;
}

export type JsonApiLinks = Record<string, string | null | { href: string } | undefined>;

/** A response document. `included` carries each related resource once, never one that is also primary data. */
export interface JsonApiDocument<TMeta = Record<string, unknown>> {
    data?: JsonApiResource | JsonApiResource[] | null;
    included?: JsonApiResource[];
    meta?: TMeta;
    links?: JsonApiLinks;
}

/** A document with one resource (kept for the typed session calls). */
export interface JsonApiDataResponse<TAttributes> {
    data: JsonApiResource<TAttributes>;
}

/** `meta` of a paginated list. */
export interface JsonApiPageMeta {
    page: number;
    page_size: number;
    total: number;
    total_page: number;
}

export interface JsonApiErrorObject {
    status: string;
    /** Machine-readable reason. Branch on this, never on `detail` (the text may change). */
    code?: string;
    title: string;
    /** User-safe text, shown as is. */
    detail?: string;
    /** Exactly one of these when the error is about one part of the request. */
    source?: { pointer?: string; parameter?: string; header?: string };
}

export interface JsonApiErrorResponse {
    errors: JsonApiErrorObject[];
}

/** Query parameters a JSON:API endpoint may take (each endpoint lists which it accepts). */
export interface JsonApiQuery {
    /** Relationships to expand. `[]` sends `include=` (expand nothing); leave it out for the endpoint's default. */
    include?: string[];
    /** Sparse fieldsets per type, e.g. `{ notes: ["title"] }`. */
    fields?: Record<string, string[]>;
    /** Field(s) to sort by, `-` prefix for descending. */
    sort?: string | string[];
    /** The endpoint's filters. Empty values (`undefined`, `null`, `""`, `[]`) are left out; arrays become a comma list. */
    filter?: Record<string, string | number | boolean | Array<string | number> | null | undefined>;
    /** 1-based page and size. */
    page?: { number?: number; size?: number };
}
