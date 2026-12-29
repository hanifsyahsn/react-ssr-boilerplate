// @vitest-environment node
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pkg from "../../package.json";
import { VALID_ACCESS, testApp } from "../test/testApp";
import { CLIENT_ERROR_PATH, CLIENT_ERROR_SCRIPT, MAX_CLIENT_ERRORS_LOGGED_PER_MINUTE, redact } from "./clientErrors";
import { MAX_REPORTS_LOGGED_PER_VISITOR, logAsJson } from "./log";

// AD-43, the server half: what a browser reports ends up as one line in our own log, without who the visitor is.

const REPORT = {
    kind: "error",
    name: "TypeError",
    message: "x is not a function",
    stack: "TypeError: x is not a function\n    at f (https://app.test/_app/bundle.1.js:1:234)",
    page: "/account/devices",
    version: "1.2.3",
};

describe("POST /client-errors (AD-43)", () => {
    let error: ReturnType<typeof vi.spyOn>;
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        logAsJson(true);
        error = vi.spyOn(console, "error").mockImplementation(() => {});
        warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    });
    afterEach(() => {
        logAsJson(false);
        vi.useRealTimers();
    });

    const post = (app: ReturnType<typeof testApp>, body: unknown, type = "application/json") =>
        request(app)
            .post(CLIENT_ERROR_PATH)
            .set("Content-Type", type)
            .set("User-Agent", "Test Browser 1.0")
            .send(typeof body === "string" ? body : JSON.stringify(body));
    const logged = () => error.mock.calls.map((call: unknown[]) => JSON.parse(String(call[0])));

    it("logs one line with the error, the page, the app version and the browser, and answers 204", async () => {
        const res = await post(testApp(), REPORT).set("X-Request-ID", "req-1");
        expect(res.status).toBe(204);
        expect(logged()).toEqual([
            {
                time: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/),
                level: "ERROR",
                msg: "[client] error",
                request_id: "req-1",
                kind: "error",
                err: "TypeError: x is not a function",
                page: "/account/devices",
                version: "1.2.3",
                browser: "Test Browser 1.0",
                stack: REPORT.stack,
            },
        ]);
    });

    it("never logs who the visitor is: no cookie, no address, nothing else the report carries", async () => {
        await post(testApp(), { ...REPORT, user: "Demo User", email: "someone@example.com" })
            .set("Cookie", VALID_ACCESS)
            .set("X-Forwarded-For", "203.0.113.7");
        expect(error).toHaveBeenCalledTimes(1);
        const line = String(error.mock.calls[0]?.[0]);
        for (const secret of ["mock-access", "203.0.113.7", "Demo User", "someone@example.com"])
            expect(line).not.toContain(secret);
    });

    it("takes emails, queries and tokens out of the texts it does log", async () => {
        const token = "Zk3".repeat(15);
        await post(testApp(), {
            ...REPORT,
            message: `No user jane.doe+x@example.com at https://app.test/reset-password?token=abc123 (${token})`,
            stack: `Error\n    at https://app.test/x.js?token=abc123:1:2\n    ${token}`,
            page: "/reset-password?token=abc123",
        });
        const [line] = logged();
        expect(line.err).toBe("TypeError: No user [email] at https://app.test/reset-password?[query] ([long value])");
        expect(line.page).toBe("/reset-password");
        const text = JSON.stringify(line);
        for (const secret of ["jane", "@example.com", "abc123", token]) expect(text).not.toContain(secret);
    });

    it.each([
        "https://app.test/notes?filter=foo(bar)&code=042917",
        "https://app.test/search?q=O'Brien&code=042917",
        'x?a="b"&code=042917',
        "https://app.test/cb#code=042917",
    ])("takes out the whole query, also after a bracket or a quote: %s", async (url) => {
        await post(testApp(), { ...REPORT, message: `Failed at ${url} today`, stack: `at f (${url}:1:2)`, page: url });
        const text = JSON.stringify(logged());
        expect(text).toContain("today");
        expect(text).not.toContain("042917");
    });

    it("leaves no half of a token where a long text is cut", async () => {
        const token = "Zk3".repeat(15);
        const app = testApp();
        // The first long value shrinks the text, so what stood near the cut moves into view.
        const page = (length: number) => `/${"b".repeat(300)}/${"a/".repeat(length)}${token}`;
        for (let length = 30; length < 55; length++) await post(app, { ...REPORT, page: page(length) });
        expect(logged()).toHaveLength(25);
        expect(JSON.stringify(logged())).not.toContain("Zk3");
    });

    it.each([
        ["no page", undefined],
        ["a page that isn't text", { toString: null }],
    ])("logs a report with %s without one", async (_case, page) => {
        expect((await post(testApp(), { ...REPORT, page })).status).toBe(204);
        expect(logged()).toHaveLength(1);
        expect(logged()[0]).not.toHaveProperty("page");
    });

    it("keeps a forged report on one line of its own, whatever it contains", async () => {
        await post(testApp(), {
            ...REPORT,
            message: `x\n{"level":"ERROR","msg":"[ssr] 500"}\u001b[31m`,
            stack: "y ".repeat(9000),
        });
        expect(error).toHaveBeenCalledTimes(1);
        const line = String(error.mock.calls[0]?.[0]);
        expect(line).not.toMatch(/[^\x20-\x7e]/);
        expect(line.length).toBeLessThan(6000);
        expect(JSON.parse(line)).toMatchObject({
            msg: "[client] error",
            err: `TypeError: x\n{"level":"ERROR","msg":"[ssr] 500"}?[31m`,
        });
    });

    it.each([
        ["broken JSON", "{", "application/json", 400],
        ["a report without a message", { kind: "error" }, "application/json", 400],
        ["a message that isn't text", { message: { a: 1 } }, "application/json", 400],
        ["a list", "[1]", "application/json", 400],
        ["plain text, which another site's page could send", REPORT, "text/plain", 400],
        ["a body over the size limit", { ...REPORT, stack: "x".repeat(33 * 1024) }, "application/json", 413],
    ])("refuses %s with an empty answer and no log line", async (_case, body, type, status) => {
        const res = await post(testApp(), body, type);
        expect(res.status).toBe(status);
        expect(res.text).toBe("");
        expect(error).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
    });

    it("stops logging a flood after 60 lines, says so once, and logs again the next minute", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        const app = testApp();
        for (let i = 0; i < MAX_CLIENT_ERRORS_LOGGED_PER_MINUTE + 5; i++)
            expect((await post(app, REPORT)).status).toBe(204);
        expect(MAX_CLIENT_ERRORS_LOGGED_PER_MINUTE).toBe(60);
        expect(error).toHaveBeenCalledTimes(60);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0]?.[0])).toContain("[client] too many reports");

        vi.setSystemTime(Date.now() + 60_000);
        await post(app, REPORT);
        expect(error).toHaveBeenCalledTimes(61);
    });

    it("leaves room for everyone else when one visitor floods it, whatever they write in front of their address", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        const app = testApp();
        const from = (forwardedFor: string) => post(app, REPORT).set("X-Forwarded-For", forwardedFor);
        for (let i = 0; i < 70; i++) expect((await from(`198.51.100.${i}, 203.0.113.7`)).status).toBe(204);
        expect(error).toHaveBeenCalledTimes(MAX_REPORTS_LOGGED_PER_VISITOR);
        expect(warn).toHaveBeenCalledTimes(1);

        await from("203.0.113.8");
        expect(error).toHaveBeenCalledTimes(MAX_REPORTS_LOGGED_PER_VISITOR + 1);
        expect(JSON.stringify([...error.mock.calls, ...warn.mock.calls])).not.toContain("203.0.113"); // who it was is never logged

        vi.setSystemTime(Date.now() + 60_000);
        await from("203.0.113.7");
        expect(error).toHaveBeenCalledTimes(MAX_REPORTS_LOGGED_PER_VISITOR + 2);
    });

    it("answers a crafted long text at once instead of keeping the server busy", () => {
        const started = Date.now();
        for (const text of ["?", "a", "a.", "@a", "a@a.", "-"]) redact(text.repeat(20_000), 4000);
        expect(Date.now() - started).toBeLessThan(500);
    });
});

describe("the reporting script in the page (AD-43)", () => {
    it("is the first script of every page, before the bundle, and names this app version", async () => {
        const res = await request(testApp()).get("/");
        const firstScript = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(res.text)?.[1];
        expect(firstScript?.startsWith(CLIENT_ERROR_SCRIPT)).toBe(true);
        expect(res.text.indexOf("<script")).toBe(
            res.text.indexOf(CLIENT_ERROR_SCRIPT) - (/<script nonce="[^"]+">/.exec(res.text)?.[0].length ?? 0)
        );
        expect(res.text.indexOf(CLIENT_ERROR_SCRIPT)).toBeLessThan(res.text.indexOf("/_app/bundle"));
        expect(CLIENT_ERROR_SCRIPT).toContain(`version:"${pkg.version}"`);
    });

    it("is plain old JavaScript, so a browser too old for the bundle can still report that", () => {
        expect(CLIENT_ERROR_SCRIPT).not.toMatch(/=>|\b(const|let|async|class)\b|`|\?\.|\?\?/);
    });
});
