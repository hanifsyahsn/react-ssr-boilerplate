import { type MouseEvent, useEffect, useRef } from "react";
import { NavigationType, useLocation, useNavigationType } from "react-router";
import { matchRoute } from "../../matchRoute";
import { pageTitle } from "../../pageTitle";

/** Id of the `<main>` around every page. */
export const MAIN_ID = "main";

/** First thing the Tab key reaches: past the navigation, straight to the page. */
export function SkipLink() {
    const skip = (event: MouseEvent) => {
        const main = document.getElementById(MAIN_ID);
        if (!main) return;
        event.preventDefault(); // no `#main` in the address; before React runs, the plain link does the same
        main.focus();
    };
    return (
        <a className="skip-link" href={`#${MAIN_ID}`} onClick={skip}>
            Skip to content
        </a>
    );
}

/**
 * Does on a page change inside the app what the browser does when it loads a page: the tab gets the page's title, the
 * new page starts at the top, and the focus goes to its heading, so a screen reader says where the user is and the next
 * Tab continues from there. Without it the focus stays on a link of the page before, or on nothing.
 * Only another path counts; a new query is the same page. Runs when the new page is on screen (`lazyPage`).
 */
export function PageChange() {
    const { pathname, hash } = useLocation();
    const navigationType = useNavigationType();
    const shownOn = useRef(pathname);

    useEffect(() => {
        if (shownOn.current === pathname) return;
        shownOn.current = pathname;
        document.title = pageTitle(matchRoute(pathname));
        // Back and forward: the browser puts the page back where it was.
        if (navigationType !== NavigationType.Pop && !hash) window.scrollTo(0, 0);
        const main = document.getElementById(MAIN_ID);
        if (!main) return;
        // The page chose where to start itself, e.g. in its first field. Not `main`: the page before left it there.
        const focused = document.activeElement;
        if (focused !== main && main.contains(focused)) return;
        const heading = main.querySelector("h1");
        if (heading) heading.tabIndex = -1; // can take the focus, but the Tab key doesn't stop there
        (heading ?? main).focus({ preventScroll: true });
    }, [pathname, hash, navigationType]);

    return null;
}
