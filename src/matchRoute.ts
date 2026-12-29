import { type Params, matchRoutes } from "react-router";
import { routes } from "./routes";
import type { AppRoute } from "./types/routing";

const candidates = routes.map((route) => ({ path: route.path, handle: route }));

/**
 * The route a raw (not decoded) path belongs to, found by React Router itself: what is decided here (login needed,
 * never stored, data to load) then always belongs to the page `<Routes>` renders, whatever the path's spelling.
 * `params` are the ones `useParams()` gives that page.
 */
export function matchPage(pathname: string): { route: AppRoute | undefined; params: Readonly<Params> } {
    const match = matchRoutes(candidates, { pathname })?.[0];
    return { route: match?.route.handle, params: match?.params ?? {} };
}

/**
 * What tells one page from another: the path and the query, so `/notes?id=1` and `/notes?id=9` are two. The same on
 * both sides: a browser keeps a lone `?` at the end out of `location.search`, the server gets to see it.
 */
export const pageAddress = ({ pathname, search }: { pathname: string; search: string }): string =>
    search === "?" ? pathname : pathname + search;

export const matchRoute = (pathname: string): AppRoute | undefined => matchPage(pathname).route;
