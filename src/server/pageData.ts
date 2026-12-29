import { JsonApiError } from "../service/jsonApi";
import type { ApiReader } from "../service/apiReader";
import { pageDataKept, pageMissing } from "../store";
import type { JsonApiErrorResponse } from "../types/jsonApi";
import type { PageComponent, PageRequest } from "../types/routing";
import { isAllowedApiRequest } from "./apiAllowlist";
import { type ForwardedRequest, visitorHeaders } from "./ssrSession";

/** How long a page waits for its data. After that it goes out without, and the browser asks for the data itself. */
export const PAGE_DATA_TIMEOUT_MS = 3000;

/**
 * Reads from the backend for the visitor whose page is being made: their cookies, address and request id, like
 * `backendMeFetcher`. It answers what the browser would get for the same path: anything the /api proxy would refuse
 * (AD-17) is a 404 here too, so an id out of the address (`..`, `a/b`) can't lead to another endpoint.
 */
export function backendReader(apiBaseUrl: string, visitor: ForwardedRequest, pageSignal: AbortSignal): ApiReader {
    const get = async (path: string, options: { signal?: AbortSignal } = {}) => {
        const asked = `/api${path}`;
        const url = new URL(asked, "http://backend"); // what `fetch` would make of it
        if (!isAllowedApiRequest("GET", asked.split(/[?#]/)[0]) || !isAllowedApiRequest("GET", url.pathname)) {
            throw new JsonApiError(404, [
                {
                    status: "404",
                    code: "not_found",
                    title: "Not Found",
                    detail: "This API endpoint is not in src/server/apiAllowlist.ts.",
                },
            ]);
        }
        const res = await fetch(`${apiBaseUrl.replace(/\/+$/, "")}${url.pathname}${url.search}`, {
            headers: visitorHeaders(visitor),
            redirect: "manual", // the backend's routes don't redirect; the visitor's cookies go nowhere else
            signal: options.signal ? AbortSignal.any([pageSignal, options.signal]) : pageSignal,
        });
        if (res.ok) return { data: await res.json() };
        const body = (await res.json().catch(() => null)) as Partial<JsonApiErrorResponse> | null;
        throw new JsonApiError(res.status, Array.isArray(body?.errors) ? body.errors : [], {
            requestId: res.headers.get("x-request-id") ?? undefined,
        });
    };
    return { get };
}

interface PageDataOptions {
    request: Omit<PageRequest, "api" | "signal" | "keep">;
    /** `pageAddress`: the browser compares it with its own. */
    address: string;
    readerFor: (signal: AbortSignal) => ApiReader;
    timeoutMs?: number;
    /** The backend or the page's code failed. Not for a 4xx: that is an answer, and the browser gets it too. */
    onFailure: (err: unknown) => void;
}

/** Runs the page's `fetchData`. Never rejects and never takes longer than its time: the page goes out in any case. */
export async function loadPageData(
    fetchData: NonNullable<PageComponent["fetchData"]>,
    options: PageDataOptions
): Promise<void> {
    const { request, address, readerFor, timeoutMs = PAGE_DATA_TIMEOUT_MS, onFailure } = options;
    const { store } = request;
    const time = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeIsUp = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
            const error = new DOMException(`The page's data took longer than ${timeoutMs} ms`, "TimeoutError");
            reject(error);
            time.abort(error);
        }, timeoutMs);
    });
    try {
        await Promise.race([
            fetchData({
                ...request,
                api: readerFor(time.signal),
                signal: time.signal,
                keep: (key, data) => store.dispatch(pageDataKept({ address, key, data })),
            }),
            timeIsUp,
        ]);
    } catch (err) {
        if (err instanceof JsonApiError && err.status === 404) store.dispatch(pageMissing({ address }));
        else if (!(err instanceof JsonApiError && err.status >= 400 && err.status < 500)) onFailure(err);
    } finally {
        clearTimeout(timer);
        time.abort(); // calls nobody waits for any more, e.g. next to one that failed: without it they'd have no limit
    }
}
