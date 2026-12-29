import { use } from "react";
import { useLocation } from "react-router";
import type { AppRoute, PageComponent } from "../types/routing";

declare global {
    interface Window {
        /** Reloads the page unless that was tried already; from the page's first script (`BUNDLE_RETRY_SCRIPT`). */
        __reloadOnce?: () => boolean;
    }
}

interface Visit {
    id: string;
    page: Promise<PageComponent>;
}

/** A page whose code is a file of its own, loaded when it is needed. */
export type LazyPage = PageComponent & {
    /** Name of the file, `_app/page-<chunk>.<hash>.js`: how the server finds it in the client build's manifest. */
    chunk: string;
    /** Loads the code (once). A failed try is forgotten, so the next one asks again. */
    preload: () => Promise<PageComponent>;
};

const never = () => new Promise<never>(() => {});

/** The old page stays alive until the server has answered with the next one. Later than this it isn't coming: stopped. */
const NEXT_PAGE_UNDER_WAY_MS = 10_000;

/** When the browser last said it is leaving this page; -Infinity: it isn't. */
let leftAt = Number.NEGATIVE_INFINITY;

/**
 * A browser that leaves the page (a reload, a link to another site) drops the files on their way, which looks the same
 * as a file that is gone. Then nothing must happen: the next page is coming. That also holds for a file asked for just
 * after the browser said so (React shows the page clicked last while the pointer's request was dropped already).
 * Listens only while a file is on its way, because Firefox doesn't keep a page with this listener for the back button.
 */
async function unlessLeaving<T>(load: () => Promise<T>): Promise<T> {
    if (typeof window === "undefined") return load();
    // One listener per file: a shared one would be gone for all as soon as the first file is here.
    const leave = () => {
        leftAt = Date.now();
    };
    window.addEventListener("beforeunload", leave);
    try {
        return await load();
    } catch (error) {
        if (Date.now() - leftAt < NEXT_PAGE_UNDER_WAY_MS) return never();
        throw error;
    } finally {
        window.removeEventListener("beforeunload", leave);
    }
}

// The back and forward buttons bring an address back with the `location.key` it had: counted, so that is a new visit too.
let backOrForward = 0;
if (typeof window !== "undefined") {
    window.addEventListener("popstate", () => {
        backOrForward += 1;
    });
    // Back on this page, kept alive by the browser: no longer leaving.
    window.addEventListener("pageshow", () => {
        leftAt = Number.NEGATIVE_INFINITY;
    });
}

/**
 * `load` is `() => import(...)` with `webpackChunkName: "page-<chunk>"` (a test keeps the two names equal).
 * The page on screen first is loaded before React starts, on both sides, so its HTML hydrates at once. Later ones
 * load on the way: React Router changes pages in a transition, so the old page stays until the new one can be shown.
 */
export function lazyPage(chunk: string, load: () => Promise<{ default: PageComponent }>): LazyPage {
    let page: PageComponent | undefined;
    let loading: Promise<PageComponent> | undefined;
    // What one visit waits for. React renders a waiting page again and again and must get the same promise each time;
    // the next visit gets a new one, so a page that failed once is not lost for as long as the tab is open.
    let visit: Visit | undefined;

    let reload: { pathname: string; at: number } | undefined;

    /**
     * The page's file can't be had: most likely a newer version was deployed while this tab was open and the old file
     * is gone. The address bar already names the page asked for, so loading it again gives that page in the new
     * version, and the old page stays on screen until then. When that was tried already, the error screen (AD-28)
     * says so. Not offline (it would replace the app with the browser's own page), and not when the visitor has gone
     * somewhere else meanwhile: that page would lose what they typed.
     */
    const loadAgain = (pathname: string, error: unknown): Promise<never> => {
        if (navigator.onLine && window.location.pathname === pathname) {
            // Clicked again while the reload is under way: it is still coming, nothing went wrong.
            if (reload?.pathname === pathname && Date.now() - reload.at < NEXT_PAGE_UNDER_WAY_MS) return never();
            if (window.__reloadOnce?.()) {
                reload = { pathname, at: Date.now() };
                return never();
            }
        }
        throw error;
    };

    const startVisit = (id: string, pathname: string) => {
        const mine: Visit = {
            id,
            // Clicked twice: only the visit on its way reloads, the one before it would use up the one reload.
            page: preload().catch((error) => (visit === mine ? loadAgain(pathname, error) : never())),
        };
        return mine;
    };

    const preload = () => {
        loading ??= unlessLeaving(async () => {
            try {
                page = (await load()).default;
                return page;
            } finally {
                loading = undefined;
            }
        });
        return loading;
    };

    // biome-ignore lint/correctness/noComponentHookFactories: called once per page at module level (src/routes.ts), like React.lazy
    const Lazy: PageComponent = (props) => {
        const { key, pathname } = useLocation();
        const id = `${backOrForward} ${key}`;
        if (!page && visit?.id !== id) visit = startVisit(id, pathname);
        const Page = page ?? use((visit as Visit).page);
        return <Page {...props} />;
    };

    return Object.assign(Lazy, { chunk, preload: () => (page ? Promise.resolve(page) : preload()) });
}

const isLazy = (component: PageComponent): component is LazyPage => "preload" in component;

/** The route's page itself, its code loaded: it can be rendered at once, and its `fetchData` is there. */
export async function loadPage(route: AppRoute | undefined): Promise<PageComponent | undefined> {
    return route && isLazy(route.component) ? route.component.preload() : route?.component;
}

/** Name of the page's own file, or undefined when it is part of the main bundle. */
export function chunkOf(route: AppRoute | undefined): string | undefined {
    return route && isLazy(route.component) ? route.component.chunk : undefined;
}
