import { matchRoute } from "../matchRoute";
import { loadPage } from "../pages/lazyPage";

/**
 * Loads a page's code as soon as the pointer or the focus reaches a link to it, so the click finds it ready.
 * A failure is ignored here: only going to the page needs the file (`lazyPage` handles that).
 */
export function preloadLinkedPages(root: Document): void {
    const onIntent = (event: Event) => {
        const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
        if (link && link.origin === window.location.origin) loadPage(matchRoute(link.pathname)).catch(() => undefined);
    };
    root.addEventListener("pointerover", onIntent, { passive: true });
    root.addEventListener("focusin", onIntent);
}
