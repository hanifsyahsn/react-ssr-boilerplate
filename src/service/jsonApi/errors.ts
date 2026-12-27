import axios from "axios";
import type { JsonApiErrorObject, JsonApiErrorResponse } from "../../types/jsonApi";

/** Shown when an answer carries no `detail` of its own (e.g. a proxy's 502, a non-JSON:API body). */
export const DEFAULT_ERROR_MESSAGE = "Something went wrong. Please try again.";

const ATTRIBUTE_POINTER = /^\/data\/attributes\/([^/]+)/;
const ATTRIBUTE_PATH = /^\/data\/attributes\/(.+)$/;

/** A JSON pointer's segments with `~1` → `/` and `~0` → `~` undone (RFC 6901). */
const unescapePointer = (path: string) =>
    path
        .split("/")
        .map((segment) => segment.replace(/~1/g, "/").replace(/~0/g, "~"))
        .join("/");

/**
 * The backend answered with an error status (AD-16). `message` is the first error's `detail` (user-safe text,
 * shown as is), else its `title`, else the caller's fallback; on a 5xx it ends with `(ref: <X-Request-ID>)`, so
 * a user's report finds the request in the server logs (a 4xx explains itself). Branch on `code`, never on text.
 */
export class JsonApiError extends Error {
    readonly status: number;
    /** The first error's `code`. */
    readonly code?: string;
    readonly errors: JsonApiErrorObject[];
    /** The backend's `X-Request-ID` (missing when the request never reached the backend). */
    readonly requestId?: string;
    /** A 429's `Retry-After`, whole seconds. */
    readonly retryAfterSeconds?: number;

    constructor(
        status: number,
        errors: JsonApiErrorObject[],
        options: { fallback?: string; requestId?: string; retryAfterSeconds?: number } = {}
    ) {
        const first = errors[0];
        const text = first?.detail || first?.title || options.fallback || DEFAULT_ERROR_MESSAGE;
        super(options.requestId && status >= 500 ? `${text} (ref: ${options.requestId})` : text);
        this.name = "JsonApiError";
        this.status = status;
        this.code = first?.code;
        this.errors = errors;
        this.requestId = options.requestId;
        this.retryAfterSeconds = options.retryAfterSeconds;
    }

    /**
     * Messages for form fields, keyed by attribute (`/data/attributes/email` → `email`; a nested pointer such as
     * `/data/attributes/items/2/note` → `items`). The first message per field wins.
     */
    fieldErrors(): Record<string, string> {
        // A Map, then own properties: a field named like an Object property (`constructor`, `__proto__`) is
        // neither skipped as "already there" nor turned into a prototype.
        const found = new Map<string, string>();
        for (const error of this.errors) {
            const field = error.source?.pointer?.match(ATTRIBUTE_POINTER)?.[1];
            if (field && !found.has(field)) found.set(field, error.detail || error.title);
        }
        return Object.fromEntries(found);
    }

    /**
     * Messages keyed by the whole path under `/data/attributes/` (`/data/attributes/rows/2/due_date` →
     * `rows/2/due_date`, `/data/attributes/name` → `name`): for forms with repeated parts (rows, items), so each
     * message goes under its own row and field and none is dropped. The first message per path wins.
     */
    pointerErrors(): Record<string, string> {
        const found = new Map<string, string>();
        for (const error of this.errors) {
            const raw = error.source?.pointer?.match(ATTRIBUTE_PATH)?.[1];
            if (!raw) continue;
            const path = unescapePointer(raw);
            if (!found.has(path)) found.set(path, error.detail || error.title);
        }
        return Object.fromEntries(found);
    }

    /** Messages not tied to an attribute (business rules, a query parameter, a header): for the alert above a form. */
    otherMessages(): string[] {
        return this.errors
            .filter((error) => !error.source?.pointer?.match(ATTRIBUTE_POINTER))
            .map((error) => error.detail || error.title);
    }
}

/** No answer at all (offline, DNS, connection refused). */
export class NetworkError extends Error {
    constructor(message = "Can't reach the server. Please check your connection and try again.") {
        super(message);
        this.name = "NetworkError";
    }
}

/** The request ran out of time (axios `timeout`). */
export class TimeoutError extends Error {
    constructor(message = "The server took too long to answer. Please try again.") {
        super(message);
        this.name = "TimeoutError";
    }
}

export type ApiFailure = JsonApiError | NetworkError | TimeoutError;

function header(headers: unknown, name: string): string | undefined {
    const value = (headers as Record<string, unknown> | undefined)?.[name];
    return typeof value === "string" && value ? value : undefined;
}

/** `Retry-After` in whole seconds; the HTTP-date form, 0 and a number too big to be exact are ignored. */
function retryAfterOf(headers: unknown): number | undefined {
    const value = header(headers, "retry-after")?.trim();
    if (!value || !/^\d+$/.test(value)) return undefined;
    const seconds = Number(value);
    return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : undefined;
}

function errorsOf(body: unknown): JsonApiErrorObject[] {
    const errors = (body as Partial<JsonApiErrorResponse> | null | undefined)?.errors;
    return Array.isArray(errors) ? errors : [];
}

/**
 * Turns whatever an API call threw into one of the error classes above. A cancelled request (AbortController)
 * and any other Error come back unchanged, so callers can tell them apart; a thrown non-Error is wrapped.
 */
export function toApiError(err: unknown, fallback?: string): Error {
    if (err instanceof JsonApiError || err instanceof NetworkError || err instanceof TimeoutError) return err;
    if (!axios.isAxiosError(err) || axios.isCancel(err)) return err instanceof Error ? err : new Error(String(err));

    if (err.response) {
        const { status, data, headers } = err.response;
        return new JsonApiError(status, errorsOf(data), {
            fallback,
            requestId: header(headers, "x-request-id"),
            retryAfterSeconds: retryAfterOf(headers),
        });
    }
    if (err.code === "ECONNABORTED" || err.code === "ETIMEDOUT") return new TimeoutError();
    return new NetworkError();
}
