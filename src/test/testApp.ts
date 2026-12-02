import path from "node:path";
import { createApp, type AppConfig } from "../server/app";

/**
 * createApp() with test-friendly defaults: the mock session endpoints on (no
 * latency), live reload off. Pass `mockAuth: false` + `apiBaseUrl` to test
 * against a fake backend.
 */
export function testApp(overrides: Partial<AppConfig> = {}) {
    return createApp({
        isDev: true,
        apiBaseUrl: "http://127.0.0.1:9", // nothing listens here; override to test the proxy
        clientDir: path.resolve(__dirname, "fixtures/client"),
        liveReloadMode: "off",
        buildId: "test-build",
        mockAuth: true,
        authLatencyMs: 0,
        ...overrides,
    });
}

/** An `app-access-token` cookie the mock accepts (token not expired). */
export const VALID_ACCESS = `app-access-token=mock-access.${Date.now() + 60 * 60 * 1000}`;
/** An `app-access-token` cookie whose token has expired (cookie still there, like the real backend). */
export const EXPIRED_ACCESS = "app-access-token=mock-access.1";

/** Pulls `window.__PRELOADED_STATE__ = {...};` out of an SSR HTML document. */
export function preloadedState(html: string): any {
    const match = html.match(/window\.__PRELOADED_STATE__ = (.*);\s*<\/script>/);
    if (!match) throw new Error("no preloaded state in HTML");
    return new Function(`return (${match[1]});`)();
}
