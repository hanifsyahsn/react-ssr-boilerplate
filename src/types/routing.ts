import type { ComponentType } from "react";
import type { AppStore } from "../store";

export type PageComponent = ComponentType<{ context?: RouteContext }> & {
    fetchData?: (store: AppStore) => Promise<void>;
};

export interface RouteContext {
    url?: string;
    status?: number;
}

export interface AppRoute {
    path: string;
    component: PageComponent;
    /** Name of the page in the browser's tab (`pageTitle`). Only the home page has none: it has the app's name alone. */
    title?: string;
    protected?: boolean;
    /**
     * The page's HTML is never stored (`Cache-Control: no-store`), e.g. a page reached by a link that carries a
     * one-time token in its query. Default: `no-cache` (revalidated), like every page.
     */
    noStore?: boolean;
}
