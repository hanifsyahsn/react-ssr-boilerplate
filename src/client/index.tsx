import { useEffect } from "react";
import { hydrateRoot } from "react-dom/client";
import App from "../pages/App";
import { RuntimeConfigProvider, browserRuntimeConfig } from "../config/runtimeConfig";
import { BrowserRouter } from "react-router";
import { Provider, useStore } from "react-redux";
import { type AppStore, checkSessionThunk, createStore, type PreloadedRootState } from "../store/index";
import { setStore } from "../store/storeRef";
import { AuthEnums } from "../enums/auth";
import { Loading } from "../components/loading";
import { LiftLoader } from "../components/loading/LiftLoader";
import { matchRoute } from "../matchRoute";
import { loadPage } from "../pages/lazyPage";
import { preloadLinkedPages } from "./preloadLinkedPages";
import "../styles/global.css";

// webpack's own variable: what it puts on the tag of a file it loads later.
declare let __webpack_nonce__: string | undefined;

declare global {
    interface Window {
        __PRELOADED_STATE__?: PreloadedRootState;
    }
}

// The page policy (AD-40) lets the next page's file in through 'strict-dynamic'. Safari before 15.4 doesn't know that
// word and asks for the nonce on that tag too: the one this file came in with. The property, not the attribute, which
// browsers show as empty.
if (typeof __webpack_nonce__ === "string") __webpack_nonce__ = document.currentScript?.nonce;

/**
 * The server saw a session cookie but couldn't tell whether the session is alive: the browser holds the refresh cookie,
 * so it finishes the check (refresh + me). In an effect, once React has taken over the page: the answer can be there at
 * once (offline), and a page that no longer fits the server's HTML is thrown away and drawn anew.
 */
function CheckSession() {
    const store = useStore() as AppStore;
    useEffect(() => {
        if (store.getState().data.auth.status === AuthEnums.CHECKING) store.dispatch(checkSessionThunk());
    }, [store]);
    return null;
}

function start(): void {
    const store = createStore(window.__PRELOADED_STATE__);
    setStore(store);

    // hydrateRoot attaches React's listeners right away: from here on React handles taps
    // itself, so the HTML shell's early-tap script stops remembering them (AD-11).
    window.__reactListening = true;

    hydrateRoot(
        document.getElementById("root") as HTMLElement,
        // AD-29: the same runtime config the server rendered with (window.__APP_CONFIG__).
        <RuntimeConfigProvider value={browserRuntimeConfig()}>
            <BrowserRouter>
                <Provider store={store}>
                    <Loading>
                        <App />
                    </Loading>
                    <CheckSession />
                    <LiftLoader />
                </Provider>
            </BrowserRouter>
        </RuntimeConfigProvider>
    );

    preloadLinkedPages(document);
}

// The page's own code first (its file is already on the way, named in the HTML): hydrated without it, its buttons would
// be dead until it came, and a state change in between would no longer fit the server's HTML. When it can't be loaded
// React starts anyway: the page then tries again or shows the error screen.
export const started: Promise<void> = loadPage(matchRoute(window.location.pathname))
    .catch(() => undefined)
    .then(start);
