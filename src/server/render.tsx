import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router-dom/server";
import { Provider } from "react-redux";
import serialize from "serialize-javascript";
import App from "../pages/App";
import { DEFAULT_RUNTIME_CONFIG, RuntimeConfigProvider, type RuntimeConfig } from "../config/runtimeConfig";
import { Loading } from "../components/loading";
import { LiftLoader } from "../components/loading/LiftLoader";
import type { AppStore } from "../store";
import type { RouteContext } from "../types/routing";
import type { ClientAssets } from "./clientAssets";
import { BUNDLE_RETRY_ONERROR, EARLY_INPUT_SCRIPT, LOADER_CSS, LOADER_HTML } from "./boot";

/** Server-side tree. Must stay structurally identical to src/client/index.tsx. */
export function renderAppHtml(
    url: string,
    store: AppStore,
    context: RouteContext,
    runtimeConfig: RuntimeConfig = DEFAULT_RUNTIME_CONFIG
): string {
    return renderToString(
        <RuntimeConfigProvider value={runtimeConfig}>
            <StaticRouter location={url}>
                <Provider store={store}>
                    <Loading>
                        <App context={context} />
                    </Loading>
                    <LiftLoader />
                </Provider>
            </StaticRouter>
        </RuntimeConfigProvider>
    );
}

/** Serialized state, safe to inline in a <script> (no `</script>` breakout). */
export function serializeState(state: unknown): string {
    return serialize(state).replace(/</g, "\\u003c");
}

interface HtmlDocumentOptions {
    appHtml: string;
    state: unknown;
    status: number;
    liveReloadScript: string;
    /** Hashed bundle and stylesheet (AD-10), from dist/client-assets.json. */
    assets: ClientAssets;
    /** AD-29: the browser-visible runtime config this page was rendered with (public: never a secret). */
    runtimeConfig?: RuntimeConfig;
}

export function htmlDocument({
    appHtml,
    state,
    status,
    liveReloadScript,
    assets,
    runtimeConfig = DEFAULT_RUNTIME_CONFIG,
}: HtmlDocumentOptions): string {
    return `<!DOCTYPE html>
<html>
    <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />

        <title>${status === 404 ? "404 Not Found" : "SSR Boilerplate"}</title>

        <style>
            ${LOADER_CSS}
        </style>
        <link rel="stylesheet" href="${assets.css}" />

        <link
            href="https://fonts.googleapis.com/css2?family=Roboto+Mono:wght@400;500;600;700&display=swap"
            rel="stylesheet"
        />

        <!-- AD-11: taps before React listens are remembered (and native submits blocked) -->
        <script>${EARLY_INPUT_SCRIPT}</script>
        <!-- Deferred: downloads while the page parses, runs after it (so after the state below).
             fetchpriority high: Chrome fetches defer scripts at low priority, behind images.
             onerror: a page naming a bundle an earlier deploy had reloads once. -->
        <script defer fetchpriority="high" src="${assets.js}" onerror="${BUNDLE_RETRY_ONERROR}"></script>
    </head>
    <body>
        ${LOADER_HTML}

        <div id="root">${appHtml}</div>
        <script>
            window.__PRELOADED_STATE__ = ${serializeState(state)};
        </script>
        <script>
            window.__APP_CONFIG__ = ${serializeState(runtimeConfig)};
        </script>
        ${liveReloadScript}
    </body>
</html>
`;
}
