import type { AppRoute } from "./types/routing";

/** The app's name: the end of every page's title, the whole title of the home page, and `name` in the web app manifest. */
export const SITE_NAME = "SSR Boilerplate";

/** What the app is, for a page that has no description of its own, and `description` in the web app manifest. */
export const SITE_DESCRIPTION = "A React app rendered on the server.";

/** What a page says about itself, from its data (`usePageHead`). */
export interface PageHead {
    title?: string | null;
    description?: string | null;
}

/** A search result or a link preview shows no more than this. */
const MAX_DESCRIPTION_LENGTH = 200;

/** One line: a user's text can hold line breaks. */
const oneLine = (text: string | null | undefined) => text?.replace(/\s+/g, " ").trim();

/** What the browser's tab, history and bookmarks call a page: "Login · <name>". The same on both sides. */
export function pageTitle(route: AppRoute | undefined, status = 200, own?: string | null): string {
    const name = status === 404 ? "Page not found" : oneLine(own) || route?.title;
    return name ? `${name} · ${SITE_NAME}` : SITE_NAME;
}

/** What a search result or a link shared in a chat says below the title. */
export function pageDescription(route: AppRoute | undefined, status = 200, own?: string | null): string {
    if (status === 404) return SITE_DESCRIPTION;
    const letters = [...(oneLine(own) || route?.description || SITE_DESCRIPTION)]; // an emoji is never cut in half
    if (letters.length <= MAX_DESCRIPTION_LENGTH) return letters.join("");
    return `${letters
        .slice(0, MAX_DESCRIPTION_LENGTH - 1)
        .join("")
        .trimEnd()}…`;
}
