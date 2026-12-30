import { createContext, useContext, useEffect } from "react";
import { useLocation } from "react-router";
import { matchRoute } from "../matchRoute";
import { type PageHead, pageDescription, pageTitle } from "../pageTitle";
import type { RouteContext } from "../types/routing";

/** On the server: where a page leaves what `usePageHead` got, for the HTML around it. In the browser null. */
export const PageHeadContext = createContext<RouteContext | null>(null);

/** In the browser: what the page on screen said about itself. */
let current: PageHead = {};

/** Gives the tab, and the description for whoever shares the address, what belongs to the page on screen. */
export function showPageHead(pathname: string, status = 200): void {
    const route = matchRoute(pathname);
    const title = pageTitle(route, status, current.title);
    const description = pageDescription(route, status, current.description);
    document.title = title;
    const texts = {
        'name="description"': description,
        'property="og:title"': title,
        'property="og:description"': description,
    };
    for (const [which, text] of Object.entries(texts)) {
        document.head.querySelector(`meta[${which}]`)?.setAttribute("content", text);
    }
}

/**
 * Names a page after what it shows: `usePageHead({ title: note?.title })` for the note of `/notes/:id`. In the first
 * HTML when the server had the data (`fetchData`), else as soon as the browser has it; until then, and for whatever is
 * left out or empty, the route's own `title` and `description` count. Once per page, before any early return.
 */
export function usePageHead({ title, description }: PageHead): void {
    const context = useContext(PageHeadContext);
    if (context) context.head = { title, description };
    const { pathname } = useLocation();
    useEffect(() => {
        current = { title, description };
        showPageHead(pathname);
        return () => {
            current = {}; // the next page's name is not this one's
        };
    }, [title, description, pathname]);
}
