// @vitest-environment node
import type http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SITE_DESCRIPTION, SITE_NAME } from "../pageTitle";
import { TEST_USER } from "../test/render";
import { VALID_ACCESS, preloadedState, testApp } from "../test/testApp";
import { MAX_FAILURES_LOGGED_PER_MINUTE, logAsJson } from "./log";
import { backendReader } from "./pageData";

// Data a page loads on the server (`fetchData`), against a fake backend on a real port and the pages of
// src/test/fixtureRoutes.tsx.

vi.mock("../routes", () => import("../test/fixtureRoutes"));
vi.mock("./apiAllowlist", async (original) => {
    const actual = await original<typeof import("./apiAllowlist")>();
    const isAllowedApiRequest = actual.apiAllowlist([
        ...actual.API_ALLOWLIST,
        { method: "GET", path: "/api/notes/:id" },
    ]);
    return { ...actual, isAllowedApiRequest };
});

let backend: http.Server | undefined;
let asked: { path: string; headers: http.IncomingHttpHeaders }[];
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
    asked = [];
    error = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
    backend?.closeAllConnections();
    backend?.close();
    backend = undefined;
});

const me = {
    data: {
        type: "users",
        id: TEST_USER.id,
        attributes: { email: TEST_USER.email, name: TEST_USER.name, role: TEST_USER.role },
    },
};
const note = (id: string) => ({ data: { type: "notes", id, attributes: { title: `Note ${id}` } } });
const problem = (status: number, code: string) => ({ errors: [{ status: String(status), code, title: code }] });

/** `/api/me` knows the visitor; the note is answered by `answer`. */
async function appWith(answer: express.RequestHandler, overrides: Parameters<typeof testApp>[0] = {}) {
    const api = express();
    api.get("/api/me", (_req, res) => void res.json(me));
    api.use((req, res, next) => {
        asked.push({ path: req.originalUrl, headers: req.headers });
        answer(req, res, next);
    });
    const apiBaseUrl = await new Promise<string>((resolve) => {
        const server = api.listen(0, "127.0.0.1", () =>
            resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
        );
        backend = server;
    });
    return testApp({ mockAuth: false, apiBaseUrl, ...overrides });
}

const answerNote: express.RequestHandler = (req, res) => void res.json(note(req.path.split("/").pop() ?? ""));

describe("a page that loads its data on the server", () => {
    it("has the record named in the address in its first HTML, and keeps it for the browser", async () => {
        const res = await request(await appWith(answerNote)).get("/notes/7");
        expect(res.status).toBe(200);
        expect(res.text).toContain("<h1>Note 7</h1>");
        expect(preloadedState(res.text).data.pageData).toEqual({ "note:7": { title: "Note 7" } });
    });

    it("can't be broken out of by the data: `<` in the inlined state is escaped", async () => {
        const evil = "</script><script>alert(1)</script>";
        const app = await appWith((_req, res) => {
            res.json({ data: { type: "notes", id: "7", attributes: { title: evil } } });
        });
        const res = await request(app).get("/notes/7");
        const stateScript = res.text.match(/window\.__PRELOADED_STATE__ = (.*);/)![1];
        expect(stateScript).not.toContain("</script>");
        expect(preloadedState(res.text).data.pageData["note:7"]).toEqual({ title: evil });
        expect(res.text).not.toContain("<script>alert(1)");
    });

    it("goes out for an address that starts with several slashes, too", async () => {
        const res = await request(testApp()).get("//?tab=1");
        expect(res.status).toBe(200);
        expect(res.text).toContain("start page");
        expect(preloadedState(res.text).data.pageData).toEqual({ tab: "1" });
    });

    it("asks the backend as the visitor: their cookies, address, browser and request id", async () => {
        await request(await appWith(answerNote))
            .get("/notes/7")
            .set({
                Cookie: "app-access-token=abc",
                "User-Agent": "Visitor/1",
                "X-Forwarded-For": "203.0.113.7",
                "X-Request-ID": "req-1",
            });
        expect(asked).toHaveLength(1);
        expect(asked[0]).toMatchObject({
            path: "/api/notes/7",
            headers: {
                cookie: "app-access-token=abc",
                "user-agent": "Visitor/1",
                "x-forwarded-for": expect.stringMatching(/^203\.0\.113\.7, /),
                "x-request-id": "req-1",
                accept: "application/vnd.api+json",
            },
        });
    });

    it("knows the address, decoded, its query and who is signed in", async () => {
        const app = await appWith(answerNote);
        const signedIn = await request(app).get("/asked/caf%C3%A9?tab=a%26b").set("Cookie", "app-access-token=abc");
        expect(preloadedState(signedIn.text).data.pageData.asked).toEqual({
            params: { name: "café" },
            tab: "a&b",
            user: TEST_USER,
        });
        const guest = await request(app).get("/asked/x");
        expect(preloadedState(guest.text).data.pageData.asked).toEqual({
            params: { name: "x" },
            tab: null,
            user: null,
        });
    });

    it("reads from the mock when the app runs on the mock", async () => {
        const res = await request(testApp()).get("/sessions").set("Cookie", VALID_ACCESS);
        expect(res.text).toContain("sessions page");
        expect(preloadedState(res.text).data.pageData.sessions.data).toHaveLength(3);
    });
});

describe("a page named after its data", () => {
    const head = (res: request.Response) => {
        const find = (tag: RegExp) => tag.exec(res.text)?.[1]?.replace(/&amp;/g, "&"); // an app's own name may hold one
        return {
            title: find(/<title>(.*)<\/title>/),
            description: find(/<meta name="description" content="(.*)" \/>/),
            shared: [
                find(/<meta property="og:title" content="(.*)" \/>/),
                find(/<meta property="og:description" content="(.*)" \/>/),
            ],
        };
    };
    const both = (title: string, description: string) => ({ title, description, shared: [title, description] });

    it("has them in the first HTML, for link previews and search engines too", async () => {
        const res = await request(await appWith(answerNote)).get("/named/7");
        expect(head(res)).toEqual(both(`Note 7 · ${SITE_NAME}`, "All about Note 7"));
    });

    it("has the route's when the data could not be had", async () => {
        const app = await appWith((_req, res) => void res.status(500).json(problem(500, "internal_error")));
        expect(head(await request(app).get("/named/7"))).toEqual(
            both(`Named note · ${SITE_NAME}`, "A note with a name of its own.")
        );
    });

    it("tells nothing of itself when the record doesn't exist", async () => {
        const app = await appWith((_req, res) => void res.status(404).json(problem(404, "not_found")));
        expect(head(await request(app).get("/named/9"))).toEqual(
            both(`Page not found · ${SITE_NAME}`, SITE_DESCRIPTION)
        );
    });

    it("leaves its name to no other visitor's page", async () => {
        const app = await appWith(answerNote);
        await request(app).get("/named/7");
        expect(head(await request(app).get("/one-time"))).toEqual(both(SITE_NAME, SITE_DESCRIPTION));
    });
});

describe("a record that doesn't exist", () => {
    it("takes nothing along that was loaded for it before: another page could take it for its own", async () => {
        const app = await appWith((req, res, next) =>
            req.path.endsWith("/first")
                ? answerNote(req, res, next)
                : void res.status(404).json(problem(404, "not_found"))
        );
        const res = await request(app).get("/two-answers/9");
        expect(res.status).toBe(404);
        expect(preloadedState(res.text).data.pageData).toEqual({});
    });

    it("is named with its query, which tells it from the pages beside it that do exist", async () => {
        const app = await appWith((_req, res) => void res.status(404).json(problem(404, "not_found")));
        const res = await request(app).get("/notes?id=9");
        expect(res.text).toContain("<h1>404 - Page Not Found</h1>");
        expect(preloadedState(res.text).data.missingPage).toBe("/notes?id=9");
    });

    it("is a 404 with the 'Page not found' page and title", async () => {
        const res = await request(
            await appWith((_req, res) => void res.status(404).json(problem(404, "not_found")))
        ).get("/notes/9");
        expect(res.status).toBe(404);
        expect(res.text).toContain("<h1>404 - Page Not Found</h1>");
        expect(res.text).toContain(`<title>Page not found · ${SITE_NAME}</title>`);
        expect(preloadedState(res.text).data.missingPage).toBe("/notes/9");
        expect(error).not.toHaveBeenCalled();
    });

    it.each(["/notes/a%2Fb", "/two-answers/%2e%2e%2Fme", "/two-answers/.%09.%2Fme"])(
        "is one too when the id would lead to another endpoint: %s never gets there",
        async (path) => {
            const res = await request(await appWith(answerNote)).get(path);
            expect(res.status).toBe(404);
            expect(asked.map((call) => call.path).filter((called) => called !== "/api/notes/first")).toEqual([]);
        }
    );
});

describe("when the data can't be had, the page goes out without it and the browser asks", () => {
    /** The page itself, not an error page, and nothing kept for it. */
    const expectPageWithoutData = (res: request.Response) => {
        expect(res.status).toBe(200);
        expect(res.text).toContain("<h1>Note</h1>");
        expect(preloadedState(res.text).data).toMatchObject({ pageData: {}, missingPage: null });
    };

    it("the backend fails: logged with the path, never the query", async () => {
        const app = await appWith((_req, res) => void res.status(500).json(problem(500, "internal_error")));
        expectPageWithoutData(await request(app).get("/notes/7?token=s3cret").set("X-Request-ID", "req-1"));
        expect(error).toHaveBeenCalledExactlyOnceWith(
            '[ssr] page data failed {"path":"/notes/7"}',
            expect.objectContaining({ status: 500 })
        );
    });

    it("leaves the request id in the log line, so the backend's own line is found", async () => {
        logAsJson(true);
        try {
            const app = await appWith((_req, res) => void res.status(500).json(problem(500, "internal_error")));
            await request(app).get("/notes/7").set("X-Request-ID", "req-1");
        } finally {
            logAsJson(false);
        }
        expect(JSON.parse(String(error.mock.lastCall?.[0]))).toMatchObject({
            msg: "[ssr] page data failed",
            request_id: "req-1",
            path: "/notes/7",
        });
    });

    it("the backend sends the server elsewhere: no answer for the page either, so it is logged", async () => {
        expectPageWithoutData(await request(await appWith((_req, res) => res.redirect("/elsewhere"))).get("/notes/7"));
        expect(asked).toHaveLength(1);
        expect(error).toHaveBeenCalledOnce();
    });

    it("one of two calls fails: the other is let go at once, not left open for good", async () => {
        const closed = vi.fn();
        const app = await appWith((req, res) => {
            if (req.path.endsWith("/fails"))
                return void setTimeout(() => res.status(500).json(problem(500, "internal_error")), 50);
            req.once("close", closed);
        });
        expect((await request(app).get("/at-once")).status).toBe(200);
        await vi.waitFor(() => expect(closed).toHaveBeenCalled());
    });

    it("the backend is down", async () => {
        expectPageWithoutData(await request(testApp({ mockAuth: false })).get("/notes/7"));
        expect(error).toHaveBeenCalledOnce();
    });

    it("the backend says nothing: the page waits for its time only, then lets go of the call", async () => {
        const closed = vi.fn();
        const app = await appWith((req) => void req.once("close", closed), { pageDataTimeoutMs: 150 });
        const start = performance.now();
        expectPageWithoutData(await request(app).get("/notes/7"));
        expect(performance.now() - start).toBeGreaterThan(140);
        await vi.waitFor(() => expect(closed).toHaveBeenCalled());
        expect(error).toHaveBeenCalledExactlyOnceWith(
            '[ssr] page data failed {"path":"/notes/7"}',
            expect.objectContaining({ name: "TimeoutError" })
        );
    });

    it("the page's own code waits for something that never comes", async () => {
        const start = performance.now();
        const res = await request(testApp({ pageDataTimeoutMs: 150 })).get("/endless-data");
        expect(res.text).toContain("page without its data");
        expect(performance.now() - start).toBeLessThan(2000);
        expect(error).toHaveBeenCalledOnce();
    });

    it.each([401, 403])(
        "the backend refuses this visitor (%i): that is an answer, not a failure to log",
        async (status) => {
            expectPageWithoutData(
                await request(await appWith((_req, res) => void res.status(status).json(problem(status, "no")))).get(
                    "/notes/7"
                )
            );
            expect(error).not.toHaveBeenCalled();
        }
    );

    it("the answer is no JSON (a proxy's own page)", async () => {
        expectPageWithoutData(
            await request(await appWith((_req, res) => void res.send("<h1>Welcome</h1>"))).get("/notes/7")
        );
        expect(error).toHaveBeenCalledOnce();
    });

    it("the page's own code throws", async () => {
        const res = await request(testApp()).get("/broken-data");
        expect(res.status).toBe(200);
        expect(res.text).toContain("page without its data");
        expect(error).toHaveBeenCalledExactlyOnceWith(
            '[ssr] page data failed {"path":"/broken-data"}',
            expect.objectContaining({ message: "fetchData exploded" })
        );
    });

    it("what came before the failure stays, so the browser asks for the rest only", async () => {
        const app = await appWith(
            (req, res, next) => (req.path.endsWith("/first") ? answerNote(req, res, next) : undefined),
            { pageDataTimeoutMs: 150 }
        );
        const res = await request(app).get("/two-answers/2");
        expect(res.status).toBe(200);
        expect(preloadedState(res.text).data.pageData).toEqual({ first: note("first") });
    });

    it("a backend that stays down doesn't flood the log", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const app = testApp({ mockAuth: false });
        for (let i = 0; i < MAX_FAILURES_LOGGED_PER_MINUTE + 5; i++) await request(app).get("/notes/7");
        expect(error).toHaveBeenCalledTimes(MAX_FAILURES_LOGGED_PER_MINUTE);
        // Only the server's own lines: on a busy computer Redux Toolkit warns too that its development checks are slow.
        const ours = warn.mock.calls.filter(([line]) => String(line).startsWith("[ssr]"));
        expect(ours).toEqual([["[ssr] too many pages without their data, the rest of this minute is not logged"]]);
    });
});

describe("reading from the backend", () => {
    const read = (path: string) =>
        backendReader("http://backend.example.com/base/", {}, new AbortController().signal).get(path);

    it.each([
        "/users",
        "/notes/..",
        "/notes/.\t.",
        "/notes/../me",
        "/notes/.\t./me",
        "/notes/%2e%2e/me",
        "//me",
        "me",
        "/notes/a\\b",
        "/me/",
    ])("answers 404 for %j without asking: the browser wouldn't get it either", async (path) => {
        const fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);
        await expect(read(path)).rejects.toMatchObject({ name: "JsonApiError", status: 404, code: "not_found" });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("ends when the page's time is up, and when the caller's own is", async () => {
        const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({}));
        vi.stubGlobal("fetch", fetchMock);
        for (const first of ["own", "page"]) {
            const time = { own: new AbortController(), page: new AbortController() };
            await backendReader("http://backend.example.com", {}, time.page.signal).get("/notes/7", {
                signal: time.own.signal,
            });
            const { signal } = fetchMock.mock.lastCall?.[1] ?? {};
            expect(signal?.aborted, first).toBe(false);
            time[first as "own" | "page"].abort();
            expect(signal?.aborted, first).toBe(true);
        }
    });

    it("keeps the backend's own path prefix and the query, and follows no redirect with the visitor's cookies", async () => {
        const fetchMock = vi.fn(
            async () => new Response(null, { status: 302, headers: { location: "http://elsewhere.example.com/" } })
        );
        vi.stubGlobal("fetch", fetchMock);
        await expect(read("/notes/7?include=author")).rejects.toMatchObject({ status: 302 });
        expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
            "http://backend.example.com/base/api/notes/7?include=author",
            expect.objectContaining({ redirect: "manual" })
        );
    });
});
