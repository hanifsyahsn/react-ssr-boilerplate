import path from "node:path";
import express from "express";
import type { Express, Request, Response } from "express";
import cookieParser from "cookie-parser";
import { match as pathMatch } from "path-to-regexp";
import { createProxyMiddleware } from "http-proxy-middleware";
import { createStore, sessionEnded, setAuthUnauthenticated, setAuthUser } from "../store";
import { routes } from "../routes";
import { createAuthRouter } from "./authRoutes";
import { mockMe } from "./mockAuth";
import { backendMeFetcher, forwardedFor, resolveSsrSession, type MeFetcher } from "./ssrSession";
import { ACCESS_COOKIE } from "../service/session";
import {
    LOGIN_PATH,
    RESUME_PATH,
    RESUMED_COOKIE,
    RESUMED_COOKIE_OPTIONS,
    backendRefresher,
    createResumeHandler,
    isPageNavigation,
    loginReasonNotice,
    mockRefresher,
    resumeUrl,
} from "./resumeSession";
import { loginUrl } from "../service/loginNext";
import { liveReloadClientScript, registerLiveReloadEndpoint, type LiveReloadMode } from "./liveReload";
import { htmlDocument, renderAppHtml } from "./render";
import { runtimeConfigFrom } from "../config/runtimeConfig";
import { errorPageHtml } from "./errorPage";
import { createNonce, registerCspReport, setPagePolicy } from "./csp";
import { registerClientErrors } from "./clientErrors";
import { registerHealthz } from "./healthz";
import { log } from "./log";
import { registerRequestId, requestIdOf } from "./requestId";
import { registerSecurityHeaders } from "./securityHeaders";
import { NOT_FORWARDED_BODY, isAllowedApiRequest } from "./apiAllowlist";
import { CLIENT_ASSETS_PREFIX, type ClientAssets } from "./clientAssets";
import { servePrecompressed } from "./precompressed";
import { SERVICE_WORKER_PATH } from "../serviceWorker/pushWorker";
import type { RouteContext } from "../types/routing";

export interface AppConfig {
    isDev: boolean;
    /** Backend that `/api/*` is proxied to, path unchanged (`/api/me` → `{apiBaseUrl}/api/me`). */
    apiBaseUrl: string;
    /** Directory with the built client files (dist/client, the hashed ones under `_app/`). */
    clientDir: string;
    /** Hashed bundle and stylesheet the HTML names (AD-10), from dist/client-assets.json. */
    clientAssets: ClientAssets;
    liveReloadMode: LiveReloadMode;
    buildId: string;
    /**
     * MOCK_AUTH=true: the session endpoints (`/api/auth/*`, `/api/me`) are served
     * by the in-process mock and SSR asks the mock, so the app runs without the backend.
     */
    mockAuth?: boolean;
    /** CSP_REPORT_ONLY=true (AD-40): the page policy only reports. Left out, it is enforced. */
    cspReportOnly?: boolean;
    /** Simulated latency of the mock auth endpoints. */
    authLatencyMs?: number;
    /** How long the server waits for the backend on a page request (`/api/me`, resume's refresh). */
    ssrMeTimeoutMs?: number;
}

/**
 * Longest page path (raw, query not counted) the page handler routes and renders; a longer one gets 414 before
 * the session check. React Router v6 matches a run of slashes in quadratic time (GHSA-x8j4-g9rr-8j87, fixed
 * only in v7): about 0.3 s of CPU per request at Node's ~16 KB URL limit, about 4 ms at this length. Drop the
 * guard (or keep it as a plain limit) when the app moves to React Router v7.
 */
export const MAX_PAGE_PATH_LENGTH = 2048;

/**
 * Decodes the request path the way React Router does on the client, so the
 * server picks the same route (and runs its fetchData) for "/%61bout" as the
 * client renders for "/about". A malformed escape like "/%E0" is matched as-is.
 */
function decodedPath(rawPath: string): string {
    try {
        return decodeURI(rawPath);
    } catch {
        return rawPath;
    }
}

/**
 * Which requests the /api proxy forwards. Not the string "/api": that matches by
 * prefix, so a page like /apiary would be proxied. A path with a `.` or `..`
 * segment (raw or percent-encoded, e.g. /api/../healthz, /api/%2e%2e/metrics) is
 * never forwarded: the proxy sends it raw and the backend could resolve it to a
 * route outside /api. Such a request gets the JSON:API 404 below, like any path
 * not in the AD-17 allowlist (which refuses dot segments by itself too).
 */
export function isApiPath(path: string): boolean {
    if (path !== "/api" && !path.startsWith("/api/")) return false;
    let decoded: string;
    try {
        decoded = decodeURIComponent(path);
    } catch {
        return false;
    }
    if (decoded.split(/[/\\]/).some((segment) => segment === "." || segment === "..")) return false;
    // The FE-only resume route (and any trailing-slash / sub-path variant) is never proxied.
    const lower = decoded.toLowerCase();
    if (lower === RESUME_PATH || lower.startsWith(`${RESUME_PATH}/`)) return false;
    return true;
}

export function createApp(config: AppConfig): Express {
    // AD-29: the browser-visible values, the same for every page this app renders.
    const runtimeConfig = runtimeConfigFrom(config);
    const app = express();
    const liveReloadScript = liveReloadClientScript(config.liveReloadMode, config.isDev);

    // AD-27: before every route, so every answer (4xx / 5xx included) carries them.
    registerSecurityHeaders(app);

    // AD-43: one id per request, before anything that logs or calls the backend.
    registerRequestId(app);

    // AD-18: liveness first, so no static file, session check or redirect can change its answer.
    registerHealthz(app);

    // AD-40: where browsers report what the page policy (setPagePolicy below) blocked, or would have.
    registerCspReport(app);

    // AD-43: where the page's inline script reports an error in the visitor's browser.
    registerClientErrors(app);

    if (config.liveReloadMode !== "off") {
        registerLiveReloadEndpoint(app, config.buildId, config.isDev);
    }

    // AD-10: hashed names never change content, so a year and `immutable` (no revalidation).
    // A name the build doesn't have (an old deploy's bundle) is a plain 404, never the SSR
    // page: the HTML shell then reloads once for the current HTML (boot.ts).
    app.use(
        CLIENT_ASSETS_PREFIX,
        servePrecompressed(path.join(config.clientDir, CLIENT_ASSETS_PREFIX)),
        express.static(path.join(config.clientDir, CLIENT_ASSETS_PREFIX), { immutable: true, maxAge: "1y", index: false }),
        (_req: Request, res: Response) => {
            // Set when a compressed copy was promised and has gone since the server started
            res.removeHeader("Content-Encoding");
            res.status(404).set("Cache-Control", "no-store").type("text/plain").send("Not found");
        }
    );

    // AD-41: a fixed name (browsers look for updates at the same URL), so never from a cache without asking.
    // A build without it is a plain 404, never the SSR page.
    app.get(SERVICE_WORKER_PATH, (_req: Request, res: Response) => {
        res.set("Cache-Control", "no-cache");
        res.sendFile(path.basename(SERVICE_WORKER_PATH), { root: config.clientDir, cacheControl: false }, (err) => {
            if (err && !res.headersSent) {
                res.status(404).set("Cache-Control", "no-store").type("text/plain").send("Not found");
            }
        });
    });
    app.use(express.static(config.clientDir));

    // No body parser at app level: the /api proxy must forward request bodies
    // untouched (a parsed body is a consumed stream). The mock parses per route.
    app.use(cookieParser());

    // AD-25: server-side refresh for a page whose access token expired. Before
    // the mock and the proxy: the one /api/auth path that is never forwarded.
    app.all(
        RESUME_PATH,
        createResumeHandler(config.mockAuth ? mockRefresher : backendRefresher(config.apiBaseUrl, config.ssrMeTimeoutMs))
    );

    if (config.mockAuth) {
        // Answers the session endpoints before the proxy; every other listed /api path still goes to the backend.
        app.use("/api", createAuthRouter(config.authLatencyMs));
    }

    // Whole /api path forwarded as-is (the backend's routes start with /api),
    // with X-Forwarded-For / -Host / -Proto so the backend sees the visitor's IP
    // (it trusts them only from TRUSTED_PROXIES). AD-17: only the method + path
    // pairs in apiAllowlist.ts; the rest never reaches the backend.
    app.use(
        createProxyMiddleware({
            target: config.apiBaseUrl,
            pathFilter: (path, req) => isApiPath(path) && isAllowedApiRequest(req.method ?? "", path),
            changeOrigin: true,
            xfwd: true,
        })
    );

    // Every other /api request: a JSON:API 404 from here (the client reads `errors`,
    // never the SSR 404 page). In dev, say which entry is missing from the list.
    app.use((req: Request, res: Response, next) => {
        if (req.path !== "/api" && !req.path.startsWith("/api/")) return next();
        if (config.isDev) {
            console.warn(`[api] not forwarded (not in src/server/apiAllowlist.ts): ${req.method} ${JSON.stringify(req.path)}`);
        }
        res.status(404).type("application/vnd.api+json").send(NOT_FORWARDED_BODY);
    });

    const meFetcherFor = (req: Request): MeFetcher =>
        config.mockAuth
            ? async () => mockMe(req.cookies?.[ACCESS_COOKIE])
            : backendMeFetcher(
                  config.apiBaseUrl,
                  {
                      cookie: req.headers.cookie,
                      forwardedFor: forwardedFor(req),
                      userAgent: req.get("user-agent"),
                      requestId: requestIdOf(req),
                  },
                  config.ssrMeTimeoutMs
              );

    app.get(/.*/, async (req: Request, res: Response) => {
        // Before the session check and any route matching: see MAX_PAGE_PATH_LENGTH.
        if (req.path.length > MAX_PAGE_PATH_LENGTH) {
            return res.status(414).set("Cache-Control", "no-store").type("text/plain").send("URI Too Long");
        }
        const nonce = createNonce();
        try {
            const store = createStore();
            const context: RouteContext = {};

            // Resolve the session before the first render (see ssrSession.ts):
            // a user, a guest, "expired" or "checking".
            const session = await resolveSsrSession(req.cookies?.[ACCESS_COOKIE], meFetcherFor(req));

            // Expired access token on a page navigation: refresh on the server
            // first (AD-25), so the HTML comes back already signed in. Right
            // after a resume (marker cookie) the page renders CHECKING instead:
            // never a redirect loop, and the browser still gets its own try.
            if (session.kind === "expired" && isPageNavigation(req) && req.cookies?.[RESUMED_COOKIE] !== "1") {
                res.set("Cache-Control", "no-store");
                return res.redirect(302, resumeUrl(req.originalUrl));
            }

            if (session.kind === "user") {
                // Signed-in HTML (and clearing the marker cookie) must never be stored by a shared cache.
                res.set("Cache-Control", "no-store");
                // The resume worked: drop its marker, so a later expiry resumes again.
                if (req.cookies?.[RESUMED_COOKIE]) res.clearCookie(RESUMED_COOKIE, RESUMED_COOKIE_OPTIONS);
                store.dispatch(setAuthUser({ user: session.user }));
            } else if (session.kind === "guest" && session.notice) {
                res.set("Cache-Control", "no-store");
                store.dispatch(sessionEnded({ notice: session.notice }));
            } else if (session.kind === "guest") {
                // Sent here by the resume route after the backend ended the session.
                const notice = req.path === LOGIN_PATH ? loginReasonNotice(req.query.reason) : null;
                store.dispatch(notice ? sessionEnded({ notice }) : setAuthUnauthenticated());
            } else {
                // "checking" / "expired" (non-HTML or just-resumed): depends on the visitor's cookie.
                res.set("Cache-Control", "no-store");
            }

            const path = decodedPath(req.path);
            const matchedRoute =
                routes.find((r) => r.path !== "*" && pathMatch(r.path)(path)) ||
                routes.find((r) => r.path === "*");

            // A protected page is never rendered for a guest: redirect before
            // render. "Checking" / "expired" are not a guest: the browser decides after its refresh.
            // 302, not 301: browsers cache a 301 forever, which would keep
            // bouncing the user to the login page even after they log in.
            if (matchedRoute?.protected && session.kind === "guest") {
                // `next`: signing in goes back to the page asked for (src/service/loginNext.ts).
                return res.redirect(302, loginUrl(req.originalUrl));
            }

            // A page reached by a one-time link (a token in its query) is never stored by any cache.
            if (matchedRoute?.noStore) res.set("Cache-Control", "no-store");

            // A protected page loads its data only for a confirmed user. While
            // CHECKING (any cookie, even a forged one, gets there) it renders
            // without it; the page fetches on the client once the session is confirmed.
            const mayLoadData = !matchedRoute?.protected || session.kind === "user";
            if (mayLoadData && matchedRoute?.component?.fetchData) {
                await matchedRoute.component.fetchData(store);
            }

            const appHtml = renderAppHtml(req.url, store, context, runtimeConfig);

            // Temporary (302) on purpose; see the protected-route redirect above.
            if (context.url) {
                return res.redirect(302, context.url);
            }

            const status = context.status || 200;
            if (status === 404) {
                res.status(status);
            }

            // AD-10: the HTML names this build's hashed files, so a browser must ask again
            // (revalidate) every time; signed-in pages already said no-store above.
            if (!res.get("Cache-Control")) res.set("Cache-Control", "no-cache");
            res.setHeader("Content-Type", "text/html");
            setPagePolicy(res, nonce, config.cspReportOnly === true);
            res.send(
                htmlDocument({
                    appHtml,
                    state: store.getState(),
                    status,
                    liveReloadScript,
                    nonce,
                    assets: config.clientAssets,
                    runtimeConfig,
                })
            );
        } catch (err) {
            // AD-28: method + path (never the query: it can carry tokens or `next`) and the
            // error go to the server log; the visitor gets the fixed 500 page, never the stack.
            log("ERROR", `[ssr] 500 ${req.method} ${req.path}`, { request_id: requestIdOf(req) }, err);
            setPagePolicy(res, nonce, config.cspReportOnly === true);
            res.status(500).set("Cache-Control", "no-store").type("html").send(errorPageHtml(nonce));
        }
    });

    return app;
}
