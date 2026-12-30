// @vitest-environment node
import type http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { backendMeFetcher, forwardedFor, resolveSsrSession, type MeResponse } from "./ssrSession";
import { TEST_USER } from "../test/render";

const userBody = {
    data: { type: "users", id: "1", attributes: { email: TEST_USER.email, name: TEST_USER.name, role: "user" } },
};
const errorBody = (code: string) => ({ errors: [{ status: "401", code, title: "Unauthorized" }] });
const answer = (res: MeResponse) => vi.fn(async () => res);

describe("resolveSsrSession: what the server renders before the browser takes over", () => {
    it("no access cookie: a guest, without asking the backend", async () => {
        const fetchMe = answer({ status: 200, body: userBody });
        await expect(resolveSsrSession(undefined, fetchMe)).resolves.toEqual({ kind: "guest" });
        expect(fetchMe).not.toHaveBeenCalled();
    });

    it("cookie and /me 200: the signed-in user", async () => {
        await expect(resolveSsrSession("t", answer({ status: 200, body: userBody }))).resolves.toEqual({
            kind: "user",
            user: TEST_USER,
        });
    });

    it("cookie but /me 401 `unauthorized` (token expired, session may be alive): expired, so the page resumes it", async () => {
        await expect(resolveSsrSession("t", answer({ status: 401, body: errorBody("unauthorized") }))).resolves.toEqual(
            {
                kind: "expired",
            }
        );
    });

    it.each(["session_expired", "session_ended"])(
        "cookie but /me 401 `%s` (the session can't come back): a guest, no notice",
        async (code) => {
            await expect(resolveSsrSession("t", answer({ status: 401, body: errorBody(code) }))).resolves.toEqual({
                kind: "guest",
            });
        }
    );

    it("cookie but /me 401 `account_inactive`: a guest carrying the backend's message for the login page", async () => {
        const body = {
            errors: [
                {
                    status: "401",
                    code: "account_inactive",
                    title: "Unauthorized",
                    detail: "Your account is no longer active.",
                },
            ],
        };
        await expect(resolveSsrSession("t", answer({ status: 401, body }))).resolves.toEqual({
            kind: "guest",
            notice: "Your account is no longer active.",
        });
    });

    it("account_inactive without a detail: the notice falls back to the error title", async () => {
        await expect(
            resolveSsrSession("t", answer({ status: 401, body: errorBody("account_inactive") }))
        ).resolves.toEqual({ kind: "guest", notice: "Unauthorized" });
    });

    it.each([
        ["a 500", { status: 500, body: null }],
        ["a 401 without a code", { status: 401, body: null }],
        ["a 200 that isn't a user document", { status: 200, body: { data: null } }],
    ])("%s from /me: checking (a backend hiccup never logs a signed-in user out)", async (_case, res) => {
        await expect(resolveSsrSession("t", answer(res))).resolves.toEqual({ kind: "checking" });
    });

    it("the backend unreachable or too slow: checking", async () => {
        const fetchMe = vi.fn(async (): Promise<MeResponse> => {
            throw new Error("timeout");
        });
        await expect(resolveSsrSession("t", fetchMe)).resolves.toEqual({ kind: "checking" });
    });
});

describe("forwardedFor: the visitor's IP chain the server sends on its own backend calls", () => {
    /** A page request as Express sees it: headers plus the address that connected (nginx / the Docker gateway). */
    const pageRequest = (headers: Record<string, string>, remoteAddress?: string) => ({
        get: (name: string) => headers[name.toLowerCase()],
        socket: { remoteAddress },
    });

    it("keeps the visitor's IP from the proxy in front and appends the address that connected, instead of replacing it", () => {
        const req = pageRequest({ "x-forwarded-for": "203.0.113.7" }, "192.0.2.1");
        expect(forwardedFor(req as never)).toBe("203.0.113.7, 192.0.2.1");
    });

    it("sends the connecting address alone when nothing is in front (local dev)", () => {
        expect(forwardedFor(pageRequest({}, "127.0.0.1") as never)).toBe("127.0.0.1");
    });

    it("keeps a longer chain whole and in order", () => {
        const req = pageRequest({ "x-forwarded-for": "198.51.100.4, 10.0.0.2" }, "192.0.2.1");
        expect(forwardedFor(req as never)).toBe("198.51.100.4, 10.0.0.2, 192.0.2.1");
    });

    it("sends nothing when there is neither a chain nor a connection address", () => {
        expect(forwardedFor(pageRequest({}) as never)).toBe("");
    });
});

describe("backendMeFetcher: GET /api/me on behalf of the visitor", () => {
    let upstream: http.Server | undefined;
    afterEach(() => upstream?.close());

    function startBackend(handler: express.RequestHandler): Promise<string> {
        const api = express();
        api.get("/api/me", handler);
        return new Promise((resolve) => {
            upstream = api.listen(0, "127.0.0.1", () =>
                resolve(`http://127.0.0.1:${(upstream!.address() as AddressInfo).port}`)
            );
        });
    }

    it("forwards the visitor's cookies, IP and User-Agent, asks for JSON:API and sends no Origin", async () => {
        let headers: http.IncomingHttpHeaders = {};
        const base = await startBackend((req, res) => {
            headers = req.headers;
            res.json(userBody);
        });

        const res = await backendMeFetcher(`${base}/`, {
            cookie: "app-access-token=t; other=1",
            forwardedFor: "203.0.113.7, 192.0.2.1",
            userAgent: "TestBrowser/1.0",
        })();

        expect(res).toEqual({ status: 200, body: userBody });
        expect(headers.cookie).toBe("app-access-token=t; other=1");
        expect(headers["x-forwarded-for"]).toBe("203.0.113.7, 192.0.2.1");
        expect(headers["user-agent"]).toBe("TestBrowser/1.0");
        expect(headers.accept).toBe("application/vnd.api+json");
        expect(headers.origin).toBeUndefined();
    });

    it("returns the status with a null body when the answer isn't JSON", async () => {
        const base = await startBackend((_req, res) => {
            res.status(502).send("Bad Gateway");
        });
        await expect(backendMeFetcher(base, {})()).resolves.toEqual({ status: 502, body: null });
    });

    it("follows no redirect: the visitor's cookies go to the backend only", async () => {
        const base = await startBackend((req, res) => {
            if (req.query.moved) res.json(userBody);
            else res.redirect("/api/me?moved=1");
        });
        await expect(backendMeFetcher(base, { cookie: "app-access-token=t" })()).resolves.toEqual({
            status: 302,
            body: null,
        });
    });

    it("gives up after the timeout", async () => {
        const base = await startBackend(() => {
            /* never answers */
        });
        await expect(backendMeFetcher(base, {}, 50)()).rejects.toThrow();
    });
});
