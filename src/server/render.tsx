import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router";
import { Provider } from "react-redux";
import serialize from "serialize-javascript";
import App from "../pages/App";
import { DEFAULT_RUNTIME_CONFIG, RuntimeConfigProvider, type RuntimeConfig } from "../config/runtimeConfig";
import { Loading } from "../components/loading";
import { LiftLoader } from "../components/loading/LiftLoader";
import { PageHeadContext } from "../hooks/usePageHead";
import type { AppStore } from "../store";
import type { RouteContext } from "../types/routing";
import type { ClientAssets } from "./clientAssets";
import { CLIENT_ERROR_SCRIPT } from "./clientErrors";
import { BUNDLE_RETRY_SCRIPT, BUNDLE_SCRIPT_CLASS, EARLY_INPUT_SCRIPT, LOADER_CSS, LOADER_HTML } from "./boot";

/** Server-side tree. Must render the same HTML as src/client/index.tsx (a context provider adds none). */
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
                        <PageHeadContext value={context}>
                            <App context={context} />
                        </PageHeadContext>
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

/** Text for between two tags or in a "quoted" attribute, e.g. a title that holds something a user wrote. */
const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

interface HtmlDocumentOptions {
    appHtml: string;
    state: unknown;
    /** `pageTitle()` of the page. */
    title: string;
    /** `pageDescription()` of the page. */
    description: string;
    /** Code of the live reload script, "" when it is off. */
    liveReloadScript: string;
    /** AD-40: this response's nonce, on every <script> and <style>. Never add an `on…=` or `style=` attribute: a nonce doesn't cover them. */
    nonce: string;
    /** Hashed bundle and stylesheet (AD-10), from dist/client-assets.json. */
    assets: ClientAssets;
    /** The page's own file (`chunkOf(route)`): named in the HTML, so it loads next to the bundle, not after it. */
    pageChunk?: string;
    /** AD-29: the browser-visible runtime config this page was rendered with (public: never a secret). */
    runtimeConfig?: RuntimeConfig;
}

export function htmlDocument({
    appHtml,
    state,
    title,
    description,
    liveReloadScript,
    nonce,
    assets,
    pageChunk,
    runtimeConfig = DEFAULT_RUNTIME_CONFIG,
}: HtmlDocumentOptions): string {
    const scripts = [...assets.js, ...((pageChunk && assets.pages[pageChunk]) || [])]
        .map(
            (src) =>
                `<script nonce="${nonce}" class="${BUNDLE_SCRIPT_CLASS}" defer fetchpriority="high" src="${src}"></script>`
        )
        .join("\n        ");
    return `<!DOCTYPE html>
<html lang="en">
    <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />

        <title>${escapeHtml(title)}</title>
        <meta name="description" content="${escapeHtml(description)}" />
        <!-- What a chat shows of a shared address. -->
        <meta property="og:type" content="website" />
        <meta property="og:title" content="${escapeHtml(title)}" />
        <meta property="og:description" content="${escapeHtml(description)}" />

        <!-- From public/. The .ico is for browsers that don't take the SVG (older Safari). -->
        <link rel="icon" href="/favicon.ico" sizes="32x32" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="manifest" href="/manifest.webmanifest" />

        <style nonce="${nonce}">
            ${LOADER_CSS}
        </style>
        <link rel="stylesheet" href="${assets.css}" />

        <!-- AD-11: taps before React listens are remembered (and native submits blocked);
             a page naming a bundle an earlier deploy had reloads once.
             AD-43: errors are reported to this app's own server log -->
        <script nonce="${nonce}">${CLIENT_ERROR_SCRIPT}${BUNDLE_RETRY_SCRIPT}${EARLY_INPUT_SCRIPT}</script>
        <!-- Deferred: downloads while the page parses, runs after it (so after the state below).
             fetchpriority high: Chrome fetches defer scripts at low priority, behind images. -->
        ${scripts}
    </head>
    <body>
        ${LOADER_HTML}

        <div id="root">${appHtml}</div>
        <script nonce="${nonce}">
            window.__PRELOADED_STATE__ = ${serializeState(state)};
        </script>
        <script nonce="${nonce}">
            window.__APP_CONFIG__ = ${serializeState(runtimeConfig)};
        </script>
        ${liveReloadScript && `<script nonce="${nonce}">${liveReloadScript}</script>`}
    </body>
</html>
`;
}
