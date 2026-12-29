import { useCallback, useEffect, useRef, useState } from "react";

export interface ApiState<T> {
    /** Undefined until the first answer for this key. */
    data: T | undefined;
    /** Why the last request failed. Data from before stays next to it. */
    error: Error | null;
    /** A request is on its way: the first one (`data` is undefined) or a reload (`data` is still there). */
    loading: boolean;
    /** Asks again. Resolves when the answer is in, also when it is an error (that is in `error`), so it never rejects. */
    reload: () => Promise<void>;
}

export interface UseApiOptions<T = unknown> {
    /** Keep showing the data of the key before while the next one loads: for the pages or filters of one list. */
    keepData?: boolean;
    /** The answer for the first key, there already (`usePageData`): shown at once, and not asked for again. */
    initial?: { data: T };
}

interface Answer<T> {
    key: string | null;
    data: T | undefined;
    error: Error | null;
}

const NOTHING = { key: null, data: undefined, error: null };

/**
 * Loads data in the browser and keeps it on screen while it is loaded again (AD-33).
 *
 * `key` says what is loaded, e.g. `memo:${id}`: another key loads again and, unless `keepData`, starts without data, so
 * one record never shows under the name of another. `null` = nothing to load yet, or no longer: what was loaded is
 * forgotten. For data of the signed-in user pass `null` after logout, so the next user never sees it.
 * `load` gets a signal that ends when its answer isn't wanted any more (left the page, another key, a newer reload);
 * passing it on to axios is optional: a late answer is dropped either way.
 */
export function useApi<T>(
    key: string | null,
    load: (signal: AbortSignal) => Promise<T>,
    { keepData = false, initial }: UseApiOptions<T> = {}
): ApiState<T> {
    const [answer, setAnswer] = useState<Answer<T>>(initial ? { key, data: initial.data, error: null } : NOTHING);
    const [loading, setLoading] = useState(key !== null && !initial);
    // Until another key is shown; a ref, because React's strict mode runs the first effect twice.
    const answeredKey = useRef(initial ? key : undefined);
    const latestLoad = useRef(load);
    const running = useRef<AbortController | null>(null);

    useEffect(() => {
        latestLoad.current = load;
    });

    const reload = useCallback(async () => {
        running.current?.abort();
        if (key === null) return setAnswer(NOTHING);
        const request = new AbortController();
        running.current = request;
        setLoading(true);
        let result: { data: T } | { error: Error };
        try {
            result = { data: await latestLoad.current(request.signal) };
        } catch (err) {
            result = { error: err instanceof Error ? err : new Error(String(err)) };
        }
        if (request.signal.aborted) return;
        setAnswer((before) =>
            "data" in result
                ? { key, data: result.data, error: null }
                : { key, data: before.key === key ? before.data : undefined, error: result.error }
        );
        setLoading(false);
    }, [key]);

    useEffect(() => {
        if (answeredKey.current !== key) {
            answeredKey.current = undefined;
            void reload();
        }
        return () => running.current?.abort();
    }, [key, reload]);

    // The first render with another key comes before its request: the old answer must not show for even that one.
    if (answer.key !== key)
        return { data: keepData && key !== null ? answer.data : undefined, error: null, loading: key !== null, reload };
    return { data: answer.data, error: answer.error, loading: key !== null && loading, reload };
}
