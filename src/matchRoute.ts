import { matchRoutes } from "react-router";
import { routes } from "./routes";
import type { AppRoute } from "./types/routing";

const candidates = routes.map((route) => ({ path: route.path, handle: route }));

/**
 * The route a raw (not decoded) path belongs to, found by React Router itself: what is decided here (login needed,
 * never stored, data to load) then always belongs to the page `<Routes>` renders, whatever the path's spelling.
 */
export function matchRoute(pathname: string): AppRoute | undefined {
    return matchRoutes(candidates, { pathname })?.[0]?.route.handle;
}
