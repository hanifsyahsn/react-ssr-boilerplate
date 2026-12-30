// @vitest-environment node
import type http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import express from "express";
import { AuthEnums } from "../enums/auth";
import { OFF_SITE_PATHS } from "../test/offSitePaths";
import { EXPIRED_ACCESS, VALID_ACCESS, preloadedState, testApp } from "../test/testApp";
import { safeNext } from "./resumeSession";

// AD-25: a page whose access token expired is refreshed on the server
// (GET /api/auth/resume), so the first HTML is already signed in.

const VALID_REFRESH = "app-refresh-token=mock-refresh.1";
const RESUMED = "app-resumed=1";

/** Set-Cookie headers of a response, keyed by cookie name. */
function setCookies(res: request.Response): Record<string, string> {
    const raw = res.headers["set-cookie"] as unknown as string[] | undefined;
    return Object.fromEntries((raw ?? []).map((c) => [c.slice(0, c.indexOf("=")), c]));
}

/** Turns Set-Cookie headers into a Cookie request header (name=value pairs, cleared ones dropped). */
function cookieHeader(res: request.Response): string {
    return Object.values(setCookies(res))
        .map((c) => c.split(";")[0])
        .filter((pair) => !pair.endsWith("="))
        .join("; ");
}

describe("a page navigation with an expired access token (mock session endpoints)", () => {
    it("is sent to the server-side resume with the page it came from, instead of rendering a loader", async () => {
        const res = await request(testApp())
            .get("/account/password?tab=2")
            .set("Accept", "text/html")
            .set("Cookie", EXPIRED_ACCESS);
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe("/api/auth/resume?next=%2Faccount%2Fpassword%3Ftab%3D2");
        expect(res.headers["cache-control"]).toBe("no-store");
    });

    it("comes back already signed in: resume refreshes, sets fresh cookies and returns to the page, which renders the user", async () => {
        const app = testApp();
        const resumed = await request(app)
            .get("/api/auth/resume?next=%2Faccount%2Fpassword%3Ftab%3D2")
            .set("Cookie", `${EXPIRED_ACCESS}; ${VALID_REFRESH}`);

        expect(resumed.status).toBe(302);
        expect(resumed.headers.location).toBe("/account/password?tab=2");
        const cookies = setCookies(resumed);
        expect(cookies["app-access-token"]).toMatch(/Max-Age=604800/); // the session slides: a fresh 7 days
        expect(cookies["app-refresh-token"]).toMatch(/Path=\/api\/auth/);
        expect(cookies["app-resumed"]).toMatch(/Max-Age=15;.*HttpOnly/);

        const page = await request(app)
            .get("/account/password?tab=2")
            .set("Accept", "text/html")
            .set("Cookie", cookieHeader(resumed));
        expect(page.status).toBe(200);
        expect(page.headers["cache-control"]).toBe("no-store");
        expect(preloadedState(page.text).data.auth.status).toBe(AuthEnums.AUTHENTICATED);
        // the marker is dropped once the page is signed in, so a later expiry resumes again
        expect(setCookies(page)["app-resumed"]).toMatch(/Expires=Thu, 01 Jan 1970.*HttpOnly.*SameSite=Lax/);
    });

    it("keeps 'Remember this device' through the resume: a remembered session stays remembered, any other stays not", async () => {
        const resume = (refresh: string) =>
            request(testApp())
                .get("/api/auth/resume?next=%2F")
                .set("Cookie", `${EXPIRED_ACCESS}; app-refresh-token=${refresh}`);

        const trusted = setCookies(await resume("mock-refresh.1.trusted"));
        expect(trusted["app-access-token"]).toMatch(/^app-access-token=mock-access\.\d+\.trusted;/);
        expect(trusted["app-refresh-token"]).toMatch(/^app-refresh-token=mock-refresh\.\d+\.trusted;/);

        const untrusted = setCookies(await resume("mock-refresh.1"));
        expect(untrusted["app-access-token"]).toMatch(/^app-access-token=mock-access\.\d+;/);
        expect(untrusted["app-refresh-token"]).toMatch(/^app-refresh-token=mock-refresh\.\d+;/);
    });

    it("resumes again for a token that expires soon after a successful resume (the marker doesn't linger)", async () => {
        const app = testApp();
        const signedIn = await request(app)
            .get("/")
            .set("Accept", "text/html")
            .set("Cookie", `${VALID_ACCESS}; ${RESUMED}`);
        expect(setCookies(signedIn)["app-resumed"]).toMatch(/Expires=Thu, 01 Jan 1970/);

        const later = await request(app)
            .get("/account/password")
            .set("Accept", "text/html")
            .set("Cookie", EXPIRED_ACCESS);
        expect(later.headers.location).toBe("/api/auth/resume?next=%2Faccount%2Fpassword");
    });

    it("rotates a refresh cookie that is SameSite=Lax: the condition that makes a GET that refreshes safe (no cross-site image or iframe can trigger it)", async () => {
        const res = await request(testApp())
            .get("/api/auth/resume?next=%2F")
            .set("Cookie", `${EXPIRED_ACCESS}; ${VALID_REFRESH}`);
        expect(setCookies(res)["app-refresh-token"]).toMatch(/SameSite=Lax/);
        expect(res.headers["cache-control"]).toBe("no-store");
    });

    it("never puts an emailed link's token in the login URL when the session can't come back (review R1, 1.0.7)", async () => {
        const res = await request(testApp())
            .get(`/api/auth/resume?next=${encodeURIComponent("/reset-password?token=secret-reset-token")}`)
            .set("Cookie", EXPIRED_ACCESS);
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe("/auth/login");
    });

    it("goes to login with both cookies cleared when the refresh token is gone (the session can't come back)", async () => {
        const res = await request(testApp())
            .get("/api/auth/resume?next=%2Faccount%2Fpassword")
            .set("Cookie", EXPIRED_ACCESS);
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe("/auth/login?next=%2Faccount%2Fpassword");
        expect(setCookies(res)["app-access-token"]).toMatch(/Expires=Thu, 01 Jan 1970/);
    });

    it("renders CHECKING instead of redirecting again when even the new token is rejected (never a redirect loop)", async () => {
        const res = await request(testApp())
            .get("/")
            .set("Accept", "text/html")
            .set("Cookie", `${EXPIRED_ACCESS}; ${RESUMED}`);
        expect(res.status).toBe(200);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(preloadedState(res.text).data.auth.status).toBe(AuthEnums.CHECKING);
    });

    it("leaves requests that aren't page navigations (favicon, scripts) alone: no refresh for them", async () => {
        const res = await request(testApp())
            .get("/favicon.ico")
            .set("Accept", "image/avif,image/*")
            .set("Cookie", EXPIRED_ACCESS);
        expect(res.status).not.toBe(302);
    });

    it("does not resume a guest (no access cookie) or a signed-in user", async () => {
        const guest = await request(testApp()).get("/").set("Accept", "text/html");
        const user = await request(testApp()).get("/").set("Accept", "text/html").set("Cookie", VALID_ACCESS);
        expect(guest.status).toBe(200);
        expect(user.status).toBe(200);
    });
});

describe("GET /api/auth/resume against the real backend contract (MOCK_AUTH off)", () => {
    let backend: http.Server | undefined;
    afterEach(() => backend?.close());

    interface Seen {
        method?: string;
        path?: string;
        cookie?: string;
        userAgent?: string;
        forwardedFor?: string;
        accept?: string;
        origin?: string;
        contentLength?: string;
    }

    /** Fake backend; records what reached it. */
    async function appWithBackend(handler: express.RequestHandler, seen: Seen = {}, ssrMeTimeoutMs?: number) {
        const api = express();
        api.use((req, res, next) => {
            Object.assign(seen, {
                method: req.method,
                path: req.path,
                cookie: req.headers.cookie,
                userAgent: req.get("user-agent"),
                forwardedFor: req.get("x-forwarded-for"),
                accept: req.get("accept"),
                origin: req.get("origin"),
                contentLength: req.get("content-length"),
            });
            handler(req, res, next);
        });
        const url = await new Promise<string>((resolve) => {
            backend = api.listen(0, "127.0.0.1", () =>
                resolve(`http://127.0.0.1:${(backend!.address() as AddressInfo).port}`)
            );
        });
        return testApp({ mockAuth: false, apiBaseUrl: url, ssrMeTimeoutMs });
    }

    const sessionError = (code: string) => ({ errors: [{ status: "401", code, title: "Unauthorized" }] });
    const SESSION_COOKIES = "app-access-token=old; app-refresh-token=r";

    it("refreshes with the browser's cookies, User-Agent and IP chain, omits Origin, passes every Set-Cookie on unchanged, and returns to the page", async () => {
        const seen: Seen = {};
        const app = await appWithBackend((_req, res) => {
            res.append("Set-Cookie", "app-access-token=new; Path=/; Max-Age=604799; HttpOnly; SameSite=Lax");
            res.append("Set-Cookie", "app-refresh-token=newr; Path=/api/auth; Max-Age=604799; HttpOnly; SameSite=Lax");
            res.json({ meta: {} });
        }, seen);

        const res = await request(app)
            .get("/api/auth/resume?next=%2Fnotes%2F5")
            .set("Cookie", SESSION_COOKIES)
            .set("User-Agent", "Firefox/140")
            .set("Origin", "https://app.example")
            .set("X-Forwarded-For", "203.0.113.7");

        expect(seen).toMatchObject({
            method: "POST",
            path: "/api/auth/refresh",
            cookie: SESSION_COOKIES,
            userAgent: "Firefox/140",
            accept: "application/vnd.api+json",
        });
        expect(seen.origin).toBeUndefined();
        expect(seen.forwardedFor).toMatch(/^203\.0\.113\.7, /);
        expect(seen.contentLength ?? "0").toBe("0"); // no body, so no Content-Type is needed
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe("/notes/5");
        const cookies = setCookies(res);
        expect(cookies["app-access-token"]).toBe(
            "app-access-token=new; Path=/; Max-Age=604799; HttpOnly; SameSite=Lax"
        );
        expect(cookies["app-refresh-token"]).toBe(
            "app-refresh-token=newr; Path=/api/auth; Max-Age=604799; HttpOnly; SameSite=Lax"
        );
    });

    it("is never forwarded to the backend as GET /api/auth/resume: the FE answers it", async () => {
        const seen: Seen = {};
        const app = await appWithBackend((_req, res) => res.json({ meta: {} }), seen);
        await request(app).get("/api/auth/resume?next=%2F").set("Cookie", SESSION_COOKIES);
        expect(seen.path).toBe("/api/auth/refresh");
    });

    it("ignores a cookieless request (cross-site <img>/<iframe>) without calling refresh or clearing cookies", async () => {
        const seen: Seen = {};
        const app = await appWithBackend((_req, res) => {
            res.append("Set-Cookie", "app-access-token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
            res.status(401).json(sessionError("session_expired"));
        }, seen);

        const res = await request(app).get("/api/auth/resume?next=%2Fnotes");
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe("/notes");
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.headers["set-cookie"]).toBeUndefined();
        expect(seen.path).toBeUndefined();
    });

    it("rejects wrong-case /API/auth/resume instead of calling refresh without the path-scoped refresh cookie", async () => {
        const paths: string[] = [];
        const app = await appWithBackend((req, res) => {
            paths.push(req.path);
            res.append("Set-Cookie", "app-access-token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
            res.status(401).json(sessionError("session_expired"));
        });

        const res = await request(app).get("/API/auth/resume?next=%2Fnotes").set("Cookie", "app-access-token=old");
        expect(res.status).toBe(404);
        expect(res.headers["set-cookie"]).toBeUndefined();
        expect(paths).not.toContain("/api/auth/refresh");
        expect(paths).not.toContain("/API/auth/resume");
    });

    it.each(["post", "put", "patch", "delete", "options", "head"] as const)(
        "answers %s /api/auth/resume with 405 Allow: GET and never proxies or rotates the refresh token",
        async (method) => {
            const seen: Seen = {};
            const app = await appWithBackend((_req, res) => res.json({ meta: {} }), seen);

            const res = await request(app)[method]("/api/auth/resume?next=%2F").set("Cookie", SESSION_COOKIES);
            expect(res.status).toBe(405);
            expect(res.headers.allow).toBe("GET");
            expect(res.headers["cache-control"]).toBe("no-store");
            expect(seen.path).toBeUndefined();
        }
    );

    it("never proxies trailing-slash /api/auth/resume/ to the backend", async () => {
        const paths: string[] = [];
        const app = await appWithBackend((req, res) => {
            paths.push(req.path);
            res.json({ meta: {} });
        });

        const getRes = await request(app).get("/api/auth/resume/").set("Cookie", SESSION_COOKIES);
        const postRes = await request(app).post("/api/auth/resume/").set("Cookie", SESSION_COOKIES);
        expect(getRes.status).toBe(404);
        expect(postRes.status).toBe(404);
        expect(paths).not.toContain("/api/auth/resume/");
        expect(paths).not.toContain("/api/auth/refresh");
    });

    it("returns to the page on `refresh_superseded`: another tab refreshed a moment ago and its cookies are already in the browser", async () => {
        const app = await appWithBackend((_req, res) => {
            res.status(401).json(sessionError("refresh_superseded"));
        });
        const res = await request(app).get("/api/auth/resume?next=%2Fnotes").set("Cookie", SESSION_COOKIES);
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe("/notes");
    });

    it.each(["session_expired", "session_ended"])(
        "goes to login on `%s`, passing on the backend's cookie clearing",
        async (code) => {
            const app = await appWithBackend((_req, res) => {
                res.append("Set-Cookie", "app-access-token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
                res.status(401).json(sessionError(code));
            });
            const res = await request(app).get("/api/auth/resume?next=%2Fnotes").set("Cookie", SESSION_COOKIES);
            expect(res.status).toBe(302);
            expect(res.headers.location).toBe("/auth/login?next=%2Fnotes");
            expect(setCookies(res)["app-access-token"]).toContain("Max-Age=0");
        }
    );

    it("goes to login with the reason when the account was deactivated, and the login page explains it", async () => {
        const app = await appWithBackend((_req, res) => {
            res.status(401).json(sessionError("account_inactive"));
        });
        const res = await request(app).get("/api/auth/resume?next=%2Fnotes").set("Cookie", SESSION_COOKIES);
        expect(res.headers.location).toBe("/auth/login?reason=account_inactive&next=%2Fnotes");

        const login = await request(app).get("/auth/login?reason=account_inactive");
        expect(preloadedState(login.text).data.authNotice).toBe("Your account is no longer active.");
        expect(login.text).toContain("Your account is no longer active.");
    });

    it.each([
        ["a 500", (_req: express.Request, res: express.Response) => void res.status(500).json({ errors: [] })],
        [
            "a 502 page from a proxy (not JSON)",
            (_req: express.Request, res: express.Response) => void res.status(502).send("<html>Bad Gateway</html>"),
        ],
        [
            "a 401 with an unexpected code",
            (_req: express.Request, res: express.Response) => void res.status(401).json(sessionError("unauthorized")),
        ],
    ])(
        "returns to the page on %s (a backend hiccup never logs anyone out; the page then renders CHECKING)",
        async (_case, handler) => {
            const app = await appWithBackend(handler);
            const res = await request(app).get("/api/auth/resume?next=%2Fnotes").set("Cookie", SESSION_COOKIES);
            expect(res.status).toBe(302);
            expect(res.headers.location).toBe("/notes");
            expect(setCookies(res)["app-resumed"]).toBeDefined();
        }
    );

    it.each([
        ["it refreshed", (_req: express.Request, res: express.Response) => void res.json({ meta: {} })],
        [
            "the session ended",
            (_req: express.Request, res: express.Response) =>
                void res.status(401).json(sessionError("session_expired")),
        ],
        [
            "the backend hiccups",
            (_req: express.Request, res: express.Response) => void res.status(500).json({ errors: [] }),
        ],
    ])(
        "is never stored by a caching proxy (Cache-Control: no-store) when %s: every answer carries Set-Cookie",
        async (_case, handler) => {
            const app = await appWithBackend(handler);
            const res = await request(app).get("/api/auth/resume?next=%2Fnotes").set("Cookie", SESSION_COOKIES);
            expect(res.headers["cache-control"]).toBe("no-store");
            expect(res.headers["set-cookie"]).toBeDefined();
        }
    );

    it("is never stored by a caching proxy even when the backend can't be reached", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const res = await request(testApp({ mockAuth: false }))
            .get("/api/auth/resume?next=%2Fnotes")
            .set("Cookie", SESSION_COOKIES);
        expect(res.headers["cache-control"]).toBe("no-store");
    });

    it("returns to the page when the backend can't be reached", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const app = testApp({ mockAuth: false }); // nothing listens on the default apiBaseUrl
        const res = await request(app).get("/api/auth/resume?next=%2Fnotes").set("Cookie", SESSION_COOKIES);
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe("/notes");
    });

    it("follows no redirect of the refresh, which would take the refresh cookie elsewhere, and returns to the page", async () => {
        const asked: string[] = [];
        const app = await appWithBackend((req, res) => {
            asked.push(req.path);
            res.redirect(307, "/elsewhere");
        });
        const res = await request(app).get("/api/auth/resume?next=%2Fnotes").set("Cookie", SESSION_COOKIES);
        expect(asked).toEqual(["/api/auth/refresh"]);
        expect(res.headers.location).toBe("/notes");
    });

    it("returns to the page with the marker cookie when the backend times out", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        let release: (() => void) | undefined;
        const app = await appWithBackend(
            (_req, res) => {
                release = () => res.end();
            },
            {},
            50
        );
        try {
            const res = await request(app).get("/api/auth/resume?next=%2Fnotes").set("Cookie", SESSION_COOKIES);
            expect(res.status).toBe(302);
            expect(res.headers.location).toBe("/notes");
            expect(res.headers["cache-control"]).toBe("no-store");
            expect(setCookies(res)["app-resumed"]).toBeDefined();
        } finally {
            release?.();
        }
    });

    it("sends a page navigation whose /me says `unauthorized` to resume", async () => {
        const app = await appWithBackend((_req, res) => {
            res.status(401).json(sessionError("unauthorized"));
        });
        const res = await request(app).get("/").set("Accept", "text/html").set("Cookie", "app-access-token=old");
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe("/api/auth/resume?next=%2F");
    });
});

describe("the login page's reason notice", () => {
    it.each([
        ["an unknown reason", "/auth/login?reason=session_expired"],
        ["text someone typed into the link", "/auth/login?reason=Call%20us%20now"],
        ["the reason on another page", "/?reason=account_inactive"],
        ["a repeated reason", "/auth/login?reason=account_inactive&reason=account_inactive"],
    ])("shows nothing for %s (only fixed texts, never words from the URL)", async (_case, url) => {
        const res = await request(testApp()).get(url);
        expect(preloadedState(res.text).data.authNotice).toBeNull();
    });

    it("shows the reason also when the login page's address is spelled differently", async () => {
        const res = await request(testApp()).get("/AUTH/login//?reason=account_inactive");
        expect(preloadedState(res.text).data.authNotice).toMatch(/no longer active/);
    });
});

describe("AD-37: resume never redirects to another site", () => {
    it.each(OFF_SITE_PATHS)("a refreshed session goes home instead of %s", async (_what, next) => {
        const res = await request(testApp())
            .get(`/api/auth/resume?next=${encodeURIComponent(next)}`)
            .set("Cookie", `${EXPIRED_ACCESS}; ${VALID_REFRESH}`);
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe("/");
    });

    it.each(OFF_SITE_PATHS)("an ended session goes to login without next instead of %s", async (_what, next) => {
        const res = await request(testApp())
            .get(`/api/auth/resume?next=${encodeURIComponent(next)}`)
            .set("Cookie", EXPIRED_ACCESS);
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe("/auth/login");
    });

    it.each(["/%09/evil.example", "/%5Cevil.example", "/%2Fevil.example"])(
        "a link typed with the trick decoded once by the query goes home: next=%s",
        async (next) => {
            const res = await request(testApp()).get(`/api/auth/resume?next=${next}`);
            expect(res.status).toBe(302);
            expect(res.headers.location).toBe("/");
        }
    );
});

describe("safeNext: where resume may send the browser back to", () => {
    it.each([
        ["/notes/5?tab=2#top", "/notes/5?tab=2#top"],
        ["/", "/"],
    ])("keeps a path on this site: %s", (next, expected) => {
        expect(safeNext(next)).toBe(expected);
    });

    it.each([
        ["another site", "https://evil.example/x"],
        ["a protocol-relative URL", "//evil.example/x"],
        ["a dot-segment protocol-relative URL", "/.//evil.example/phish"],
        ["a double-dot protocol-relative URL", "/..//evil.example/phish"],
        ["a nested dot-segment protocol-relative URL", "/a/..//evil.example/phish"],
        ["a dot-segment backslash host", "/.\\\\evil.example/phish"],
        ["a backslash host", "/\\evil.example/x"],
        ["a tab hiding a second slash", "/\t/evil.example"],
        ["a script URL", "javascript:alert(1)"],
        ["the resume route itself (a loop)", "/api/auth/resume?next=/"],
        ["a case-variant resume route", "/API/auth/resume?next=/"],
        ["any backend path", "/api/me"],
        ["a case-variant backend path", "/Api/me"],
        ["a malformed host", "//["],
        ["nothing", undefined],
        ["a repeated parameter", ["/a", "/b"]],
    ])("falls back to / for %s", (_case, next) => {
        expect(safeNext(next)).toBe("/");
    });
});
