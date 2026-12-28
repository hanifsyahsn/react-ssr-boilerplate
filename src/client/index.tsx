import { hydrateRoot } from "react-dom/client";
import App from "../pages/App";
import { RuntimeConfigProvider, browserRuntimeConfig } from "../config/runtimeConfig";
import { BrowserRouter } from "react-router";
import { Provider } from "react-redux";
import { checkSessionThunk, createStore, type PreloadedRootState } from "../store/index";
import { setStore } from "../store/storeRef";
import { AuthEnums } from "../enums/auth";
import { Loading } from "../components/loading";
import { LiftLoader } from "../components/loading/LiftLoader";
import { matchRoute } from "../matchRoute";
import { loadPage } from "../pages/lazyPage";
import { preloadLinkedPages } from "./preloadLinkedPages";
import "../styles/global.css";

declare global {
    interface Window {
        __PRELOADED_STATE__?: PreloadedRootState;
    }
}

function start(): void {
    const store = createStore(window.__PRELOADED_STATE__);
    setStore(store);

    // The server saw a session cookie but the access token had expired: the
    // browser holds the refresh cookie, so it finishes the check (refresh + me).
    if (store.getState().data.auth.status === AuthEnums.CHECKING) {
        store.dispatch(checkSessionThunk());
    }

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
