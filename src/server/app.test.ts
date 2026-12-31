// @vitest-environment node
import { APP_VERSION } from "../version";
import type http from "node:http";
import nodeHttp from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import express from "express";
import { AuthEnums } from "../enums/auth";
import { API_ALLOWLIST } from "./apiAllowlist";
import { BUNDLE_RETRY_SCRIPT } from "./boot";
import { SITE_NAME } from "../pageTitle";
import { PASSWORD_RESET_NOTICE } from "../service/session";
import { EXPIRED_ACCESS, TEST_CLIENT_ASSETS, VALID_ACCESS, preloadedState, testApp } from "../test/testApp";

// Integration: the real Express app (SSR + static + mock auth + proxy).

/** A fake backend on a real port: answers every request through `handler`. */
function startBackend(handler: express.RequestHandler): Promise<{ url: string; server: http.Server }> {
    const api = express();
    api.use(handler);
    return new Promise((resolve) => {
        const server = api.listen(0, "127.0.0.1", () =>
            resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server })
        );
    });
}

/**
 * Serves the app on 127.0.0.1 so the address that connects to it is known
 * exactly (supertest's own listener may report "::ffff:127.0.0.1").
 */
function listenOnLoopback(app: express.Express): Promise<{ url: string; server: http.Server }> {
    return new Promise((resolve) => {
        const server = app.listen(0, "127.0.0.1", () =>
            resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server })
        );
    });
}

/** Paths of the page's bundle scripts, in order; each deferred, first in line for the network and with a nonce. */
const bundleTags = (html: string) =>
    [
        ...html.matchAll(
            /<script nonce="[^"]+" class="client-bundle" defer fetchpriority="high" src="([^"]+)"><\/script>/g
        ),
    ].map(([, src]) => src);

describe("SSR: page rendering", () => {
    it("server-renders the matched page inside #root with a 200", async () => {
        const res = await request(testApp()).get("/");

        expect(res.status).toBe(200);
        expect(res.headers["content-type"]).toMatch(/text\/html/);
        expect(res.text).toMatch(/<div id="root">.*<h1>Home<\/h1>.*<\/div>/s);
        expect(res.text).toContain(`<title>${SITE_NAME}</title>`);
    });

    it.each([
        ["/auth/login", "Login"],
        ["/reset-password?token=x", "Set a new password"],
        ["/auth/register/", "Create an account"],
    ])("gives %s a title of its own, so tabs, history and bookmarks can be told apart", async (url, title) => {
        expect((await request(testApp()).get(url)).text).toContain(`<title>${title} · ${SITE_NAME}</title>`);
    });

    it("puts the page in <main> and a link to it before the navigation, which works before React runs", async () => {
        const { text } = await request(testApp()).get("/");
        expect(text).toMatch(
            /<a class="skip-link" href="#main">Skip to content<\/a><nav>.*<\/nav><main id="main" tabindex="-1">.*<h1>Home<\/h1>.*<\/main>/s
        );
    });

    it("names this build's hashed stylesheet and bundle (deferred, high priority) and covers the page with the loader", async () => {
        const res = await request(testApp()).get("/");
        expect(res.text).toContain(`<link rel="stylesheet" href="${TEST_CLIENT_ASSETS.css}" />`);
        expect(bundleTags(res.text)).toEqual([...TEST_CLIENT_ASSETS.js, "/_app/page-home.test1234.js"]);
        expect(res.text).toContain('<div id="server-loader" role="progressbar" aria-label="Loading">');
        expect(res.text).not.toContain("/bundle.js");
    });

    it("listens for a bundle that fails to load before the page names the bundle, so an old page can reload itself", async () => {
        const res = await request(testApp()).get("/");
        const listener = res.text.indexOf(BUNDLE_RETRY_SCRIPT);
        expect(listener).toBeGreaterThan(0);
        expect(listener).toBeLessThan(res.text.indexOf(`src="${TEST_CLIENT_ASSETS.js[0]}"`));
    });

    it("names the files of the page asked for, and of no other page, so they load next to the bundle", async () => {
        const login = await request(testApp()).get("/auth/login");
        expect(bundleTags(login.text)).toEqual([
            ...TEST_CLIENT_ASSETS.js,
            "/_app/shared.test1234.js",
            "/_app/page-login.test1234.js",
        ]);
        // Not in this build's list: the page still works, the bundle asks for the file itself.
        const other = await request(testApp()).get("/auth/register");
        expect(bundleTags(other.text)).toEqual(TEST_CLIENT_ASSETS.js);
    });

    it("runs the preloaded state before the bundle: the bundle is deferred, the state script is inline", async () => {
        const res = await request(testApp()).get("/");
        expect(res.text.indexOf("window.__PRELOADED_STATE__")).toBeGreaterThan(0);
        expect(res.text).toMatch(/<script [^>]*defer [^>]*src="\/_app\//);
    });

    it("answers unknown paths with HTTP 404, a 404 title and the NotFound page", async () => {
        const res = await request(testApp()).get("/no/such/page");
        expect(res.status).toBe(404);
        expect(res.text).toContain(`<title>Page not found · ${SITE_NAME}</title>`);
        expect(res.text).toContain("404 - Page Not Found");
    });
});

describe("SSR: data fetching", () => {
    it("does not call fetchData for pages that do not define one", async () => {
        const fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);
        await request(testApp()).get("/");
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe("SSR: auth and state hydration (mock session endpoints)", () => {
    it("marks a visitor without a session cookie as UNAUTHENTICATED", async () => {
        const res = await request(testApp()).get("/");
        expect(preloadedState(res.text).data.auth).toEqual({ user: null, status: AuthEnums.UNAUTHENTICATED });
        expect(res.text).toMatch(/<a [^>]*href="\/auth\/login"[^>]*>Login<\/a>/);
    });

    it("resolves the user from the session cookie and renders them logged in", async () => {
        const res = await request(testApp()).get("/").set("Cookie", VALID_ACCESS);
        const { auth } = preloadedState(res.text).data;
        expect(auth.status).toBe(AuthEnums.AUTHENTICATED);
        expect(auth.user).toEqual({ id: "1", email: "demo@example.com", name: "Demo User", role: "user" });
        expect(res.text).toContain("Demo User");
    });

    it("renders CHECKING when the access token is still rejected right after a resume, so the browser gets its own try", async () => {
        const res = await request(testApp())
            .get("/")
            .set("Accept", "text/html")
            .set("Cookie", `${EXPIRED_ACCESS}; app-resumed=1`);
        expect(res.status).toBe(200);
        expect(preloadedState(res.text).data.auth).toEqual({ user: null, status: AuthEnums.CHECKING });
    });

    it("gives each request a fresh store (no state leaks between users)", async () => {
        const app = testApp();
        await request(app).get("/").set("Cookie", VALID_ACCESS);
        const anonymous = await request(app).get("/");
        expect(preloadedState(anonymous.text).data.auth.user).toBeNull();
    });
});

describe("SSR: auth against the real backend contract (MOCK_AUTH off)", () => {
    let backend: http.Server | undefined;
    afterEach(() => backend?.close());

    async function appWithBackend(handler: express.RequestHandler) {
        const started = await startBackend(handler);
        backend = started.server;
        return testApp({ mockAuth: false, apiBaseUrl: started.url });
    }

    it("asks the backend's GET /api/me with the visitor's cookie and renders the user it returns", async () => {
        let seen: { path: string; cookie?: string; forwardedFor?: string } | undefined;
        const app = await appWithBackend((req, res) => {
            seen = { path: req.path, cookie: req.headers.cookie, forwardedFor: req.get("x-forwarded-for") };
            res.json({ data: { type: "users", id: "7", attributes: { email: "a@b.c", name: "Ana", role: "admin" } } });
        });

        const res = await request(app).get("/").set("Cookie", "app-access-token=jwt");

        expect(seen?.path).toBe("/api/me");
        expect(seen?.cookie).toBe("app-access-token=jwt");
        expect(seen?.forwardedFor).toBe("127.0.0.1"); // nothing in front: the connecting address alone
        expect(preloadedState(res.text).data.auth).toEqual({
            user: { id: "7", email: "a@b.c", name: "Ana", role: "admin" },
            status: AuthEnums.AUTHENTICATED,
        });
    });

    it.each([
        ["one proxy in front (nginx)", "203.0.113.7", "203.0.113.7, 127.0.0.1"],
        ["a longer chain, kept whole and in order", "198.51.100.4, 10.0.0.2", "198.51.100.4, 10.0.0.2, 127.0.0.1"],
    ])(
        "passes the visitor's IP chain on to GET /api/me with %s, appending the address that connected",
        async (_case, incoming, expected) => {
            let forwarded: string | undefined;
            const app = await appWithBackend((req, res) => {
                forwarded = req.get("x-forwarded-for");
                res.json({
                    data: { type: "users", id: "7", attributes: { email: "a@b.c", name: "Ana", role: "user" } },
                });
            });
            const site = await listenOnLoopback(app);
            try {
                await request(site.url).get("/").set("Cookie", "app-access-token=jwt").set("X-Forwarded-For", incoming);
            } finally {
                site.server.close();
            }
            expect(forwarded).toBe(expected);
        }
    );

    it("renders a guest when the backend says the session ended", async () => {
        const app = await appWithBackend((_req, res) => {
            res.status(401).json({ errors: [{ status: "401", code: "session_ended", title: "Unauthorized" }] });
        });
        const res = await request(app).get("/").set("Cookie", "app-access-token=jwt");
        expect(preloadedState(res.text).data.auth.status).toBe(AuthEnums.UNAUTHENTICATED);
    });

    it("tells a deactivated user why on the login page it renders (account_inactive from /me)", async () => {
        const app = await appWithBackend((_req, res) => {
            res.status(401).json({
                errors: [
                    {
                        status: "401",
                        code: "account_inactive",
                        title: "Unauthorized",
                        detail: "Your account is no longer active.",
                    },
                ],
            });
        });

        const res = await request(app).get("/auth/login").set("Cookie", "app-access-token=jwt");

        const { data } = preloadedState(res.text);
        expect(data.auth.status).toBe(AuthEnums.UNAUTHENTICATED);
        expect(data.authNotice).toBe("Your account is no longer active.");
        expect(res.text).toContain("Your account is no longer active.");
    });

    it("renders CHECKING (not a logout) when the backend is down", async () => {
        const app = testApp({ mockAuth: false }); // nothing listens on the default apiBaseUrl
        const res = await request(app).get("/").set("Cookie", "app-access-token=jwt");
        expect(res.status).toBe(200);
        expect(preloadedState(res.text).data.auth.status).toBe(AuthEnums.CHECKING);
    });
});

describe("static files and caching (AD-10)", () => {
    it("serves the hashed bundle and stylesheet cached for a year, immutable", async () => {
        const app = testApp();
        const js = await request(app).get("/_app/bundle.test1234.js");
        const css = await request(app).get(TEST_CLIENT_ASSETS.css);

        expect(js.status).toBe(200);
        expect(js.text).toContain("test bundle");
        expect(js.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
        expect(css.status).toBe(200);
        expect(css.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    });

    it("answers a bundle name this build doesn't have (an old deploy's) with a plain, uncached 404, never the SSR page", async () => {
        const res = await request(testApp()).get("/_app/bundle.0ld0ld00.js").set("Accept", "*/*");

        expect(res.status).toBe(404);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.headers["content-type"]).toMatch(/^text\/plain/);
        expect(res.text).not.toContain("<!DOCTYPE html>");
    });

    it("never resumes a session or redirects for a missing /_app/ file", async () => {
        const res = await request(testApp())
            .get("/_app/styles.0ld0ld00.css")
            .set("Accept", "text/html")
            .set("Cookie", EXPIRED_ACCESS);
        expect(res.status).toBe(404);
        expect(res.headers.location).toBeUndefined();
    });

    it("makes the browser revalidate a guest page's HTML every time, so it always names the current bundle", async () => {
        const res = await request(testApp()).get("/");
        expect(res.status).toBe(200);
        expect(res.headers["cache-control"]).toBe("no-cache");
    });

    it("makes the browser revalidate the 404 page too", async () => {
        const res = await request(testApp()).get("/no/such/page");
        expect(res.status).toBe(404);
        expect(res.headers["cache-control"]).toBe("no-cache");
    });

    it("keeps a signed-in page no-store (never weakened to no-cache)", async () => {
        const res = await request(testApp()).get("/").set("Cookie", VALID_ACCESS);
        expect(preloadedState(res.text).data.auth.status).toBe(AuthEnums.AUTHENTICATED);
        expect(res.headers["cache-control"]).toBe("no-store");
    });
});

describe("/api proxy", () => {
    let backend: http.Server | undefined;
    afterEach(() => backend?.close());

    /** Echoes what reached the backend: method, full path, raw body, cookie, forwarded IP. */
    async function echoBackend() {
        const started = await startBackend((req, res) => {
            let body = "";
            req.setEncoding("utf8");
            req.on("data", (chunk) => {
                body += chunk;
            });
            req.on("end", () => {
                res.json({
                    method: req.method,
                    path: req.originalUrl,
                    body,
                    contentType: req.headers["content-type"],
                    cookie: req.headers.cookie,
                    forwardedFor: req.headers["x-forwarded-for"],
                });
            });
        });
        backend = started.server;
        return started.url;
    }

    it("forwards /api requests to API_BASE_URL with the path unchanged (the backend's routes start with /api)", async () => {
        const app = testApp({ mockAuth: false, apiBaseUrl: await echoBackend() });
        const res = await request(app).get("/api/me?x=1").set("Cookie", "app-access-token=jwt");

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ method: "GET", path: "/api/me?x=1", cookie: "app-access-token=jwt" });
    });

    it("tells the backend the visitor's IP: the incoming X-Forwarded-For chain plus the address that connected", async () => {
        const site = await listenOnLoopback(testApp({ mockAuth: false, apiBaseUrl: await echoBackend() }));
        try {
            const res = await request(site.url).get("/api/me").set("X-Forwarded-For", "203.0.113.7");
            // http-proxy joins with "," (no space); both are valid list syntax for the backend
            expect(res.body.forwardedFor).toBe("203.0.113.7,127.0.0.1");
        } finally {
            site.server.close();
        }
    });

    it("forwards a JSON:API request body untouched", async () => {
        const app = testApp({ mockAuth: false, apiBaseUrl: await echoBackend() });
        const doc = JSON.stringify({ data: { type: "sessions", attributes: { email: "a@b.c", password: "pw" } } });

        const res = await request(app)
            .post("/api/auth/login")
            .set("Content-Type", "application/vnd.api+json")
            .send(doc);

        expect(res.body).toMatchObject({ method: "POST", body: doc, contentType: "application/vnd.api+json" });
    });

    describe("allowlist (AD-17): only what the FE calls reaches the backend", () => {
        it.each(API_ALLOWLIST.map((r) => [r.method, r.path] as const))("forwards %s %s", async (method, path) => {
            const app = testApp({ mockAuth: false, apiBaseUrl: await echoBackend() });
            const res = await request(app)[method.toLowerCase() as "get" | "post"](path);
            expect(res.body).toMatchObject({ method, path });
        });

        // Written out, not read from the list: dropping one of these from the list must turn this red.
        it.each([
            ["POST", "/api/auth/password-reset-requests"],
            ["POST", "/api/auth/password-resets"],
            ["POST", "/api/auth/register"],
            ["POST", "/api/auth/email-verifications"],
            ["POST", "/api/auth/password-changes"],
            ["POST", "/api/me/push-subscriptions"],
        ])("forwards %s %s, which the auth pages and web push call", async (method, path) => {
            const app = testApp({ mockAuth: false, apiBaseUrl: await echoBackend() });
            const res = await request(app).post(path);
            expect(res.body).toMatchObject({ method, path });
        });

        it.each([
            ["GET", "/api/me/sessions"],
            ["DELETE", "/api/me/sessions/6a1f0c9e-3b52-4d8e-9a10-5c2e7f4b8d31"],
            ["GET", "/api/app-config"],
            ["DELETE", "/api/me/push-subscriptions/9"],
        ])("forwards %s %s, which the devices page and web push call", async (method, path) => {
            const app = testApp({ mockAuth: false, apiBaseUrl: await echoBackend() });
            const res = await request(app)[method.toLowerCase() as "get" | "delete"](path);
            expect(res.body).toMatchObject({ method, path });
        });

        it.each([
            ["DELETE", "/api/me/sessions"],
            ["GET", "/api/me/sessions/6a1f0c9e-3b52-4d8e-9a10-5c2e7f4b8d31"],
            ["DELETE", "/api/me/sessions/a%2Fb"],
            ["DELETE", "/api/me/sessions/a/b"],
            ["GET", "/api/me/push-subscriptions"],
            ["DELETE", "/api/me/push-subscriptions"],
            ["DELETE", "/api/me/push-subscriptions/a%2Fb"],
        ])("refuses %s %s, which the app never sends", async (method, path) => {
            const app = testApp({ mockAuth: false, apiBaseUrl: await echoBackend() });
            const res = await request(app)[method.toLowerCase() as "get" | "delete"](path);
            expect(res.status).toBe(404);
            expect(res.headers["content-type"]).toContain("application/vnd.api+json");
        });

        it("forwards HEAD wherever GET is allowed", async () => {
            const app = testApp({ mockAuth: false, apiBaseUrl: await echoBackend() });
            const res = await request(app).head("/api/me");
            expect(res.status).toBe(200);
            expect(res.headers["content-type"]).toContain("application/json"); // the echo backend answered
        });

        it("refuses HEAD on an endpoint listed for POST only", async () => {
            const app = testApp({ mockAuth: false, apiBaseUrl: await echoBackend() });
            const res = await request(app).head("/api/auth/login");
            expect(res.status).toBe(404);
            expect(res.headers["content-type"]).toContain("application/vnd.api+json"); // our refusal, not the backend
        });

        it.each([
            ["GET", "/api/admin/users"],
            ["GET", "/api/notes/1"],
            ["GET", "/api"],
            ["DELETE", "/api/me"],
            ["GET", "/api/auth/login"],
            ["PATCH", "/api/me"],
            ["OPTIONS", "/api/auth/login"],
            // Not called by the FE (signed-in users are always verified, so it would always be 409).
            ["POST", "/api/me/email-verification-requests"],
        ])("answers %s %s with a JSON:API 404 and never asks the backend", async (method, path) => {
            const app = testApp({ mockAuth: false, apiBaseUrl: await echoBackend() });
            const res = await request(app)[method.toLowerCase() as "get"](path);

            expect(res.status).toBe(404);
            expect(res.headers["content-type"]).toContain("application/vnd.api+json");
            expect(JSON.parse(res.text)).toEqual({
                errors: [
                    {
                        status: "404",
                        code: "not_found",
                        title: "Not Found",
                        detail: "This API endpoint does not exist.",
                    },
                ],
            });
        });

        it.each(["/api/me/", "/api/ME", "/api/%6De", "/api/me%2F", "/api/auth%2Flogout"])(
            "never forwards %s, a spelling of a listed path the backend might route differently",
            async (path) => {
                const app = testApp({ mockAuth: false, apiBaseUrl: await echoBackend() });
                const res = await rawGet(app, path, path.includes("logout") ? "POST" : "GET");
                expect(res.status).toBe(404);
                expect(res.body).not.toContain('"method"'); // the echo backend never answered
            }
        );

        it("with MOCK_AUTH on, still refuses an unlisted path instead of sending it to the backend", async () => {
            const app = testApp({ mockAuth: true, apiBaseUrl: await echoBackend() });
            const res = await request(app).get("/api/admin/users");
            expect(res.status).toBe(404);
            expect(res.body).not.toHaveProperty("method");
        });

        it("in dev, names the refused request in the log so a missing list entry is easy to spot", async () => {
            const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
            try {
                await request(testApp({ isDev: true, mockAuth: false })).get("/api/notes");
                expect(warn).toHaveBeenCalledWith(expect.stringContaining('GET "/api/notes"'));
            } finally {
                warn.mockRestore();
            }
        });

        it("in production, refuses without logging (no log line per probe)", async () => {
            const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
            try {
                const res = await request(testApp({ isDev: false, mockAuth: false })).get("/api/notes");
                expect(res.status).toBe(404);
                expect(warn).not.toHaveBeenCalled();
            } finally {
                warn.mockRestore();
            }
        });
    });

    it("with MOCK_AUTH on, answers the session endpoints locally instead of proxying them", async () => {
        const app = testApp({ mockAuth: true, apiBaseUrl: await echoBackend() });
        const res = await request(app).get("/api/me");
        expect(res.status).toBe(401);
        expect(res.body.errors[0].code).toBe("unauthorized");
    });

    it("with MOCK_AUTH off, sends the session endpoints to the backend too", async () => {
        const app = testApp({ mockAuth: false, apiBaseUrl: await echoBackend() });
        const doc = JSON.stringify({ data: { type: "sessions", attributes: { email: "a@b.c", password: "pw" } } });

        const me = await request(app).get("/api/me");
        const login = await request(app)
            .post("/api/auth/login")
            .set("Content-Type", "application/vnd.api+json")
            .send(doc);

        expect(me.body).toMatchObject({ method: "GET", path: "/api/me" });
        expect(login.body).toMatchObject({ method: "POST", path: "/api/auth/login", body: doc });
    });

    /** Sends the path byte-for-byte (supertest / fetch would resolve the `..` before sending). */
    function rawGet(
        app: ReturnType<typeof testApp>,
        path: string,
        method = "GET"
    ): Promise<{ status: number; body: string }> {
        return new Promise((resolve, reject) => {
            const fe = app.listen(0, "127.0.0.1", () => {
                const req = nodeHttp.request(
                    { host: "127.0.0.1", port: (fe.address() as AddressInfo).port, path, method },
                    (res) => {
                        let body = "";
                        res.on("data", (chunk) => {
                            body += chunk;
                        });
                        res.on("end", () => {
                            fe.close();
                            resolve({ status: res.statusCode ?? 0, body });
                        });
                    }
                );
                req.on("error", reject);
                req.end();
            });
        });
    }

    it.each([
        "/api/../healthz",
        "/api/%2e%2e/healthz",
        "/api/..%2fhealthz",
        "/api/notes/../../metrics",
        "/api/./me",
        "/api/%E0%A4%A",
    ])(
        "never forwards %s: a dot segment (or an undecodable path) could reach a backend route outside /api",
        async (path) => {
            const app = testApp({ mockAuth: false, apiBaseUrl: await echoBackend() });
            const res = await rawGet(app, path);
            expect(res.status).toBe(404);
            expect(res.body).not.toContain('"method"'); // the echo backend never answered
        }
    );

    it("leaves page routes alone (only /api is proxied)", async () => {
        const app = testApp({ apiBaseUrl: await echoBackend() });
        const res = await request(app).get("/apiary");
        expect(res.text).toContain("404 - Page Not Found");
    });
});

describe("live reload wiring", () => {
    it("injects the live reload script and exposes /__livereload when enabled", async () => {
        const app = testApp({ liveReloadMode: "prompt", buildId: "abc123" });
        const page = await request(app).get("/");
        expect(page.text).toContain('new EventSource("/__livereload")');
        expect(page.text).toContain('var mode = "prompt"');
        expect(page.text).toContain('var buildId = "abc123"'); // the same as the endpoint says below

        const res = await request(app)
            .get("/__livereload")
            .buffer(true)
            .parse((stream, cb) => {
                let data = "";
                stream.on("data", (chunk: Buffer) => {
                    data += chunk.toString();
                    (stream as any).destroy();
                    cb(null, data);
                });
            });
        expect(res.headers["content-type"]).toMatch(/text\/event-stream/);
        expect(res.headers["cache-control"]).toBe("no-cache");
        expect(res.body).toBe("retry: 500\ndata: abc123\n\n");
    });

    it("in npm run dev also names webpack's build and the stylesheet, for a tab that can take over just the change", () => {
        const write = vi.fn();
        const get = vi.spyOn(express.application, "get");
        testApp({ liveReloadMode: "auto", buildId: "abc123", hotBuild: "hash-1" });
        const handler = get.mock.calls.find(([route]) => route === "/__livereload")?.[1] as unknown as (
            req: object,
            res: object
        ) => void;
        get.mockRestore();
        const on = (_event: string, close: () => void) => close();
        handler({ on }, { set: vi.fn(), flushHeaders: vi.fn(), write });
        expect(write).toHaveBeenCalledExactlyOnceWith(`retry: 500\ndata: abc123 hash-1 ${TEST_CLIENT_ASSETS.css}\n\n`);
    });

    it("in production answers at once and holds no connection; a tab from an older version still understands it", async () => {
        const app = testApp({ liveReloadMode: "prompt", buildId: "abc123", isDev: false });
        const page = await request(app).get("/");
        expect(page.text).not.toContain("EventSource");
        expect(page.text).toContain('fetch("/__livereload?v="');

        const res = await request(app).get("/__livereload"); // comes back only because the answer ends
        expect(res.status).toBe(200);
        expect(res.headers["cache-control"]).toBe("no-store");
        // An older tab opened a stream: it needs this type and shape, and then waits an hour, not 5 s, to connect again.
        expect(res.headers["content-type"]).toMatch(/^text\/event-stream/);
        expect(res.text).toBe("retry: 3600000\ndata: abc123\n\n");
    });

    it("in production tells a tab older than the minimum version that it must refresh, and nobody else", async () => {
        const app = testApp({ liveReloadMode: "prompt", buildId: "abc123", isDev: false, minimumVersion: "1.2.0" });
        const answer = async (query: string) => (await request(app).get(`/__livereload${query}`)).text;
        expect(await answer("?v=1.1.9")).toBe(": refresh required\nretry: 3600000\ndata: abc123\n\n");
        for (const query of ["?v=1.2.0", "?v=1.3.0", "", "?v=1.1.9&v=1.1.8", "?v=x"]) {
            expect(await answer(query), query).toBe("retry: 3600000\ndata: abc123\n\n");
        }
        expect((await request(app).get("/")).text).toContain(`var version = "${APP_VERSION}"`);
    });

    it("injects no script and has no endpoint when LIVE_RELOAD is off", async () => {
        const app = testApp({ liveReloadMode: "off" });
        const page = await request(app).get("/");
        expect(page.text).not.toContain("EventSource");
        expect((await request(app).get("/__livereload")).status).toBe(404);
    });
});

describe("SSR of the login page (AD-26)", () => {
    it("renders the password step with no pending login in the page state: a challenge token never leaves the browser's memory", async () => {
        const res = await request(testApp()).get("/auth/login");

        expect(res.status).toBe(200);
        expect(res.text).toContain('id="password"');
        expect(preloadedState(res.text).data.loginChallenge).toBeNull();
    });

    it("renders 'Remember this device' unticked", async () => {
        const res = await request(testApp()).get("/auth/login");

        const box = res.text.match(/<input[^>]*id="trust-device"[^>]*>/)?.[0];
        expect(box).toContain('type="checkbox"');
        expect(box).not.toMatch(/checked/);
        expect(res.text).toContain("Remember this device");
    });
});

describe("SSR: fonts (AD-35)", () => {
    it("loads no font from another site: the only stylesheet is the app's own", async () => {
        const res = await request(testApp()).get("/auth/login");

        expect(res.text).not.toMatch(/fonts\.googleapis|fonts\.gstatic|Roboto/);
        const links = res.text.match(/<link[^>]*>/g) ?? [];
        expect(links.filter((link) => link.includes("stylesheet"))).toEqual([
            expect.stringMatching(/^<link rel="stylesheet" href="\/_app\/[^"]+\.css" \/>$/),
        ]);
        for (const link of links) expect(link).toMatch(/ href="\/[^/]/); // icons and the manifest too: this site only
    });
});

describe("SSR runtime config (AD-29)", () => {
    /** The object the page inlines as window.__APP_CONFIG__. */
    function appConfig(html: string) {
        const match = html.match(/window\.__APP_CONFIG__ = (.*);\s*<\/script>/);
        if (!match) throw new Error("no __APP_CONFIG__ in HTML");
        return JSON.parse(match[1]);
    }

    it("shows the demo credentials in mock mode and tells the browser so", async () => {
        const res = await request(testApp({ mockAuth: true })).get("/auth/login");

        expect(res.text).toContain("Demo credentials: demo@example.com / password123");
        expect(appConfig(res.text)).toEqual({ mockAuth: true });
    });

    it("shows no demo credentials against a real backend (MOCK_AUTH off)", async () => {
        // A guest without cookies: SSR never calls the backend, so an unreachable one is fine.
        const res = await request(testApp({ mockAuth: false, apiBaseUrl: "http://127.0.0.1:9" })).get("/auth/login");

        expect(res.status).toBe(200);
        expect(res.text).not.toContain("Demo credentials");
        expect(appConfig(res.text)).toEqual({ mockAuth: false });
    });

    it("inlines only the listed keys: no backend URL or other server setting reaches the page", async () => {
        const res = await request(testApp({ mockAuth: false, apiBaseUrl: "http://internal-api.example:8080" })).get(
            "/"
        );

        expect(Object.keys(appConfig(res.text))).toEqual(["mockAuth"]);
        expect(res.text).not.toContain("internal-api.example");
    });

    it("inlines the config on a 404 page too", async () => {
        const res = await request(testApp()).get("/no-such-page");

        expect(res.status).toBe(404);
        expect(appConfig(res.text)).toEqual({ mockAuth: true });
    });
});

describe("SSR of the forgot / reset password pages", () => {
    it("renders the forgot password form for a visitor", async () => {
        const res = await request(testApp()).get("/auth/forgot-password");

        expect(res.status).toBe(200);
        expect(res.text).toContain("Send reset link");
        expect(res.headers["cache-control"]).toBe("no-cache");
    });

    it("renders the reset form from the emailed link, never stored by a cache, and never writes the token into the page", async () => {
        const token = "Zk3-one-time-reset-token";
        const res = await request(testApp()).get(`/reset-password?token=${token}`);

        expect(res.status).toBe(200);
        expect(res.text).toContain('id="new-password"');
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.text).not.toContain(token);
    });

    it("renders the invalid-link text when the reset page is opened without a token", async () => {
        const res = await request(testApp()).get("/reset-password");

        expect(res.status).toBe(200);
        expect(res.text).toContain("This link is invalid or has expired. Ask for a new one.");
        expect(res.text).not.toContain('id="new-password"');
    });

    it("shows the fixed password-reset notice on the login page for ?reason=password_reset", async () => {
        const res = await request(testApp()).get("/auth/login?reason=password_reset");

        expect(preloadedState(res.text).data.authNotice).toBe(PASSWORD_RESET_NOTICE);
        expect(res.text).toContain(PASSWORD_RESET_NOTICE);
    });
});

describe("SSR of the register / verify email pages", () => {
    it("renders the register form for a visitor", async () => {
        const res = await request(testApp()).get("/auth/register");

        expect(res.status).toBe(200);
        expect(res.text).toContain('id="register-email"');
        expect(res.text).toContain("Create account");
    });

    it("renders Verifying your email… from the emailed link, never cached, and never writes the token into the page", async () => {
        const token = "Vq9-one-time-verify-token";
        const res = await request(testApp()).get(`/verify-email?token=${token}`);

        expect(res.status).toBe(200);
        expect(res.text).toContain("Verifying your email…");
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.text).not.toContain(token);
    });

    it("renders the invalid-link text when the verify page is opened without a token", async () => {
        const res = await request(testApp()).get("/verify-email");

        expect(res.text).toContain("This link is invalid or has expired. Ask for a new one.");
        expect(res.text).not.toContain("Verifying your email");
    });
});

describe("SSR of the change password page (protected)", () => {
    it("sends a guest to the login page with a 302", async () => {
        const res = await request(testApp()).get("/account/password");

        expect(res.status).toBe(302);
        expect(res.headers.location).toBe("/auth/login?next=%2Faccount%2Fpassword");
    });

    it("renders the form and the nav link for a signed-in user", async () => {
        const res = await request(testApp()).get("/account/password").set("Cookie", VALID_ACCESS);

        expect(res.status).toBe(200);
        expect(res.text).toContain('id="current-password"');
        expect(res.text).toContain('id="new-password"');
        expect(res.text).toContain('href="/account/password"');
    });
});

describe("SSR of the devices page (protected)", () => {
    it("sends a guest to the login page with a 302", async () => {
        const res = await request(testApp()).get("/account/devices");

        expect(res.status).toBe(302);
        expect(res.headers.location).toBe("/auth/login?next=%2Faccount%2Fdevices");
    });

    it("renders the page saying it is loading, without the devices (the browser loads them), and the nav link", async () => {
        const res = await request(testApp()).get("/account/devices").set("Cookie", VALID_ACCESS);

        expect(res.status).toBe(200);
        expect(res.text).toContain("Signed-in devices");
        expect(res.text).toContain("Loading your devices…");
        expect(res.text).not.toContain("This device");
        expect(res.text).toContain('href="/account/devices"');
    });
});
