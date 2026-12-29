import { act } from "@testing-library/react";
import { createStore, pageDataKept, pageMissing, setAuthUnauthenticated, setAuthUser } from "../store";
import { renderAppHtml } from "../server/render";
import type { RouteContext } from "../types/routing";
import { TEST_USER } from "./render";

// For tests that let the real client entry take over HTML rendered by the server's tree. Such a test calls
// `vi.resetModules()` before each case, or the client entry would start only once.

/**
 * Puts server-rendered HTML + preloaded state into the page, like the HTML shell does.
 * The session is resolved like the server does: logged in, a guest, or "checking".
 */
export function serverRender(
    url: string,
    session: boolean | "checking" = false,
    pageData: Record<string, unknown> = {},
    missing?: string
) {
    const store = createStore(); // starts CHECKING
    if (session === true) store.dispatch(setAuthUser({ user: TEST_USER }));
    if (session === false) store.dispatch(setAuthUnauthenticated());
    for (const [key, data] of Object.entries(pageData)) store.dispatch(pageDataKept({ address: url, key, data }));
    if (missing) store.dispatch(pageMissing({ address: missing }));
    const context: RouteContext = {};
    document.body.innerHTML = `<div id="server-loader"></div><div id="root">${renderAppHtml(url, store, context)}</div>`;
    window.__PRELOADED_STATE__ = store.getState();
    window.history.pushState({}, "", url);
}

export async function bootClient() {
    await act(async () => {
        await (await import("../client/index")).started;
    });
    const { storeRef } = await import("../store/storeRef");
    return storeRef!;
}

/** Leaves nothing of a page behind for the next test. */
export function removePage() {
    document.body.innerHTML = "";
    delete window.__PRELOADED_STATE__;
    delete window.__APP_CONFIG__;
    delete window.__reactListening;
    delete window.__earlyTap;
}
