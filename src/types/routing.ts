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
    protected?: boolean;
    /**
     * The page's HTML is never stored (`Cache-Control: no-store`), e.g. a page reached by a link that carries a
     * one-time token in its query. Default: `no-cache` (revalidated), like every page.
     */
    noStore?: boolean;
}
