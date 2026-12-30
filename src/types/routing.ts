import type { ComponentType } from "react";
import type { Params } from "react-router";
import type { PageHead } from "../pageTitle";
import type { ApiReader } from "../service/apiReader";
import type { AppStore } from "../store";
import type { User } from "./auth";

/** What a page's `fetchData` gets to know about the page request it loads data for. */
export interface PageRequest {
    /** From the route's path, decoded: `/notes/:id` gives `params.id`. Written by the visitor, so encode it again in a path. */
    params: Readonly<Params>;
    /** The address after `?`. */
    query: URLSearchParams;
    /** Who is signed in. On a `protected` page always someone. */
    user: User | null;
    /** Reads from the backend as this visitor. Hand it to the same service function the browser uses. */
    api: ApiReader;
    /** Ends when the time for the page's data is up. `api` heeds it by itself; pass it to any other call. */
    signal: AbortSignal;
    /** Puts an answer in the page under the key the page reads it with: `usePageData(key, ...)`. Plain JSON only. */
    keep: (key: string, data: unknown) => void;
    store: AppStore;
}

export type PageComponent = ComponentType<{ context?: RouteContext }> & {
    /**
     * Loads the page's data on the server, so the first HTML has it already. Let errors through: a 404 from the backend
     * makes this the "Page not found" page, after any other error the page goes out without data and the browser asks.
     */
    fetchData?: (request: PageRequest) => Promise<void>;
};

export interface RouteContext {
    /** Redirect there (302). */
    url?: string;
    /** Status of the page's answer. Default: 200. */
    status?: number;
    /** What the page said about itself (`usePageHead`). */
    head?: PageHead;
}

export interface AppRoute {
    path: string;
    component: PageComponent;
    /** Name of the page in the browser's tab (`pageTitle`). Only the home page has none: it has the app's name alone. */
    title?: string;
    /** One sentence for search results and link previews (`pageDescription`). Default: what the app is. */
    description?: string;
    protected?: boolean;
    /**
     * The page's HTML is never stored (`Cache-Control: no-store`), e.g. a page reached by a link that carries a
     * one-time token in its query. Default: `no-cache` (revalidated), like every page.
     */
    noStore?: boolean;
}
