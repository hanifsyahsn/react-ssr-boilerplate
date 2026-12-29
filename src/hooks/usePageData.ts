import { useEffect, useRef, useState } from "react";
import { useStore } from "react-redux";
import { useLocation } from "react-router";
import { pageAddress } from "../matchRoute";
import { JsonApiError } from "../service/jsonApi";
import { type AppStore, pageDataTaken, pageMissing } from "../store";
import { type ApiState, type UseApiOptions, useApi } from "./useApi";

/**
 * The data a page is about, e.g. the note of `/notes/:id`. On the first page the server has loaded it already
 * (`fetchData` with `keep(key, ...)`), so it is in the HTML and the browser doesn't ask again; on a page change inside
 * the app, or when the server could not get it, the browser loads it. Everything else is as in `useApi`.
 *
 * A 404 means the page itself doesn't exist: the app shows "Page not found", as the server does. For data that may be
 * missing on a page that exists, use `useApi`.
 */
export function usePageData<T>(
    key: string | null,
    load: (signal: AbortSignal) => Promise<T>,
    options: Pick<UseApiOptions, "keepData"> = {}
): ApiState<T> {
    const store = useStore() as AppStore;
    const address = pageAddress(useLocation());
    const shownAt = useRef(address); // the query may have changed since the request started
    useEffect(() => {
        shownAt.current = address;
    });
    const [fromServer] = useState(() => {
        const { pageData, pageDataOf } = store.getState().data;
        return key !== null && pageDataOf === address && Object.keys(pageData).includes(key)
            ? { key, data: pageData[key] as T }
            : undefined;
    });

    useEffect(() => {
        if (fromServer) store.dispatch(pageDataTaken({ key: fromServer.key }));
    }, [fromServer, store]);

    const loadOrMissing = async (signal: AbortSignal) => {
        try {
            return await load(signal);
        } catch (err) {
            if (!signal.aborted && err instanceof JsonApiError && err.status === 404) {
                store.dispatch(pageMissing({ address: shownAt.current }));
            }
            throw err;
        }
    };
    return useApi(key, loadOrMissing, { ...options, initial: fromServer });
}
