import type { AppRoute } from "./types/routing";

/** The app's name: the end of every page's title, the whole title of the home page, and `name` in the web app manifest. */
export const SITE_NAME = "SSR Boilerplate";

/** What the browser's tab, history and bookmarks call a page: "Login · SSR Boilerplate". The same on both sides. */
export function pageTitle(route: AppRoute | undefined, status = 200): string {
    const name = status === 404 ? "Page not found" : route?.title;
    return name ? `${name} · ${SITE_NAME}` : SITE_NAME;
}
