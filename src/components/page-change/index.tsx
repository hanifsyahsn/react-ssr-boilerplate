import { type MouseEvent, useEffect, useRef } from "react";
import { useDispatch, useSelector } from "react-redux";
import { NavigationType, useLocation, useNavigationType } from "react-router";
import { focusInReach } from "../../hooks/useInertBehind";
import { showPageHead } from "../../hooks/usePageHead";
import { pageAddress } from "../../matchRoute";
import { type AppDispatch, type RootState, pageLeft } from "../../store";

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

/** To the page's heading, so a screen reader says where the user is and the next Tab continues from there. */
export function focusPage(): void {
    const main = document.getElementById(MAIN_ID);
    if (!main) return;
    // The page chose where to start itself, e.g. in its first field. Not `main`: the page before left it there.
    const focused = document.activeElement;
    if (focused !== main && main.contains(focused)) return;
    const heading = main.querySelector("h1");
    if (heading) heading.tabIndex = -1; // can take the focus, but the Tab key doesn't stop there
    focusInReach(heading ?? main);
}

/**
 * Does on a page change inside the app what the browser does when it loads a page: the tab gets the page's title, the
 * new page starts at the top, and the focus goes to its heading (`focusPage`). Without it the focus stays on a link of the page before, or on nothing.
 * Only another path counts; a new query is the same page. Runs when the new page is on screen (`lazyPage`), and again
 * when that turns out not to exist and becomes "Page not found" (`usePageData`).
 */
export function PageChange() {
    const location = useLocation();
    const { pathname, hash } = location;
    const address = pageAddress(location);
    const navigationType = useNavigationType();
    const isMissing = useSelector((state: RootState) => state.data.missingPage === address);
    const dispatch = useDispatch<AppDispatch>();
    const shown = useRef({ address, pathname, isMissing });

    useEffect(() => {
        const before = shown.current;
        shown.current = { address, pathname, isMissing };
        if (before.address !== address) dispatch(pageLeft());
        if (before.pathname === pathname && before.isMissing === isMissing) return;
        showPageHead(pathname, isMissing ? 404 : 200); // after the page's own `usePageHead`, which it takes along
        // Back and forward: the browser puts the page back where it was.
        if (navigationType !== NavigationType.Pop && !hash) window.scrollTo(0, 0);
        focusPage();
    }, [address, pathname, isMissing, hash, navigationType, dispatch]);

    return null;
}
