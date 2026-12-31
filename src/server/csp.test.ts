// @vitest-environment node
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VALID_ACCESS, testApp } from "../test/testApp";
import { routes } from "../routes";
import { MAX_PAGE_PATH_LENGTH } from "./app";
import { CSP_REPORT_PATH, MAX_REPORTS_LOGGED_PER_MINUTE } from "./csp";
import { MAX_REPORTS_LOGGED_PER_VISITOR } from "./log";
import { liveReloadClientScript } from "./liveReload";

// AD-40: an enforced script policy with a fresh nonce per page, and the endpoint browsers report to.

const HEADER = "content-security-policy";
const REPORT_ONLY_HEADER = "content-security-policy-report-only";
/** What every answer that is not a page carries (AD-27). */
const SHORT_POLICY = "frame-ancestors 'none'";
const nonceOf = (res: request.Response, header = HEADER) => /'nonce-([^']+)'/.exec(res.headers[header] ?? "")?.[1];
/** The whole policy, as a list of its directives. */
const policyWith = (nonce: string | undefined) => [
    "default-src 'self'",
    `script-src 'nonce-${nonce}' 'strict-dynamic'`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data:",
    "connect-src 'self' https://jsonplaceholder.typicode.com", // the About demo page's data
    "worker-src 'self'", // the push service worker (AD-41)
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "report-uri /csp-report",
];
/** Opening tags of every inline or external script and every style element. */
const codeTags = (html: string) => html.match(/<(script|style)\b[^>]*>/g) ?? [];

/** What a browser refuses under the policy: tags without this response's nonce, inline handlers and styles. */
function expectOnlyNoncedCode(res: request.Response) {
    const nonce = nonceOf(res);
    expect(nonce).toBeTruthy();
    const tags = codeTags(res.text);
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) expect(tag).toContain(` nonce="${nonce}"`);
    // Attributes a nonce never covers
    for (const tag of res.text.match(/<[a-z][^>]*>/gi) ?? []) expect(tag).not.toMatch(/\s(on[a-z]+|style)=/i);
}

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe("page policy (AD-40)", () => {
    beforeEach(() => {
        vi.stubGlobal(
            "fetch",
            vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ title: "x" }) }))
        );
    });

    it("is enforced and lets only nonced scripts, own styles, same-site requests and the demo page's one outside call through", async () => {
        const res = await request(testApp()).get("/");
        expect(nonceOf(res)).toBeTruthy();
        expect(res.headers[HEADER]?.split("; ")).toEqual(policyWith(nonceOf(res)));
        expect(res.headers[REPORT_ONLY_HEADER]).toBeUndefined();
    });

    it("is enforced on an unknown page (404) too", async () => {
        const res = await request(testApp()).get("/no-such-page");
        expect(res.status).toBe(404);
        expect(res.headers[HEADER]?.split("; ")).toEqual(policyWith(nonceOf(res)));
    });

    it.each(["/", "/no-such-page"])(
        "only reports on %s with cspReportOnly, where framing stays forbidden",
        async (path) => {
            const res = await request(testApp({ cspReportOnly: true })).get(path);
            const nonce = nonceOf(res, REPORT_ONLY_HEADER);
            expect(res.headers[REPORT_ONLY_HEADER]?.split("; ")).toEqual(policyWith(nonce));
            expect(res.headers[HEADER]).toBe(SHORT_POLICY);
            // The reported policy fits the page: the same nonce is on its tags.
            for (const tag of codeTags(res.text)) expect(tag).toContain(` nonce="${nonce}"`);
        }
    );

    it("uses a new 128-bit nonce for every response", async () => {
        const app = testApp();
        const nonces = [nonceOf(await request(app).get("/")), nonceOf(await request(app).get("/"))];
        expect(nonces[0]).not.toBe(nonces[1]);
        for (const nonce of nonces) expect(Buffer.from(nonce ?? "", "base64")).toHaveLength(16);
    });

    it.each(routes.map((r) => (r.path === "*" ? "/no-such-page" : r.path)))(
        "leaves no script or style on %s that the policy blocks",
        async (path) => {
            const res = await request(testApp({ liveReloadMode: "prompt" }))
                .get(path)
                .set("Cookie", VALID_ACCESS);
            expectOnlyNoncedCode(res);
            expect(res.text).toContain("/__livereload"); // the live reload script is among the checked ones
        }
    );

    it.each([false, true])(
        "is not on answers that are not pages, which keep the short one (cspReportOnly %s)",
        async (cspReportOnly) => {
            const app = testApp({ cspReportOnly });
            const answers: [path: string, status: number][] = [
                ["/healthz", 200],
                ["/api/me", 401],
                ["/_app/bundle.test1234.js", 200],
                ["/_app/gone.js", 404],
                ["/account/devices", 302], // a guest on a protected page
                [`/${"x".repeat(MAX_PAGE_PATH_LENGTH)}`, 414],
            ];
            for (const [path, status] of answers) {
                const { headers, status: answered } = await request(app).get(path);
                expect(answered, path).toBe(status);
                expect(headers[HEADER], path).toBe(SHORT_POLICY);
                expect(headers[REPORT_ONLY_HEADER], path).toBeUndefined();
            }
        }
    );

    it("has no live reload tag when live reload is off", async () => {
        const res = await request(testApp()).get("/");
        expect(res.text).not.toContain("/__livereload");
        expect(codeTags(res.text)).toHaveLength(7); // loader style, early script, packages, app, page, state, runtime config
    });

    it("keeps style attributes out of the new-version banner, which the policy would strip", () => {
        expect(liveReloadClientScript("prompt", false, "build-1", "1.0.0")).not.toMatch(/style="/);
    });
});

describe("POST /csp-report (AD-40)", () => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    });

    const REPORT = {
        "document-uri": "https://app.test/about",
        "effective-directive": "script-src-elem",
        "violated-directive": "script-src-elem",
        "blocked-uri": "inline",
        "source-file": "https://app.test/about",
        "line-number": 12,
        "original-policy": "default-src 'self'",
    };
    const post = (app: ReturnType<typeof testApp>, body: string, type = "application/csp-report") =>
        request(app).post(CSP_REPORT_PATH).set("Content-Type", type).send(body);
    const report = (fields: object = {}) => JSON.stringify({ "csp-report": { ...REPORT, ...fields } });

    it("logs one line that says what was blocked and where, and answers 204", async () => {
        const res = await post(testApp(), report());
        expect(res.status).toBe(204);
        expect(warn.mock.calls).toEqual([
            [
                '[csp] violation {"directive":"script-src-elem","blocked":"inline","page":"https://app.test/about","source":"https://app.test/about","line":12}',
            ],
        ]);
    });

    it("never logs a query or fragment: a reset link's token stays out of the log", async () => {
        await post(
            testApp(),
            report({
                "document-uri": "https://app.test/reset-password?token=s3cret",
                "blocked-uri": "https://evil.example/x.js?token=s3cret",
                "source-file": "https://app.test/reset-password#s3cret",
            })
        );
        expect(warn).toHaveBeenCalledTimes(1);
        const line = String(warn.mock.calls[0]?.[0]);
        expect(line).toContain('"page":"https://app.test/reset-password"');
        expect(line).toContain('"blocked":"https://evil.example/x.js"');
        expect(line).not.toContain("s3cret");
    });

    it("keeps a forged report on one short line", async () => {
        await post(testApp(), report({ "blocked-uri": `x\n[ssr] 500 GET /fake\u001b[31m${"y".repeat(5000)}` }));
        const line = String(warn.mock.calls[0]?.[0]);
        expect(line).not.toMatch(/[^\x20-\x7e]/);
        expect(line.length).toBeLessThan(500);
    });

    it("falls back to the older field name some browsers send", async () => {
        await post(testApp(), report({ "effective-directive": undefined, "violated-directive": "img-src" }));
        expect(warn.mock.calls[0]?.[0]).toContain('"directive":"img-src"');
    });

    it.each([
        ["source-file", "chrome-extension"],
        ["source-file", "moz-extension://abc/content.js"],
        ["blocked-uri", "safari-web-extension://abc/x.js"],
    ])("does not log what a browser extension put into the page (%s %s)", async (field, value) => {
        const res = await post(testApp(), report({ [field]: value }));
        expect(res.status).toBe(204);
        expect(warn).not.toHaveBeenCalled();
    });

    it.each([
        ["broken JSON", "{", "application/csp-report", 400],
        ["JSON without a report", "{}", "application/csp-report", 400],
        ["a report that is not an object", '{"csp-report":"x"}', "application/csp-report", 400],
        ["a list instead of a report", '{"csp-report":[]}', "application/csp-report", 400],
        ["another content type", report(), "application/json", 400],
        [
            "a body over the size limit",
            report({ "original-policy": "x".repeat(17 * 1024) }),
            "application/csp-report",
            413,
        ],
    ])("refuses %s with an empty answer and no log line", async (_label, body, type, status) => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const res = await post(testApp(), body, type);
        expect(res.status).toBe(status);
        expect(res.text).toBe("");
        expect(warn).not.toHaveBeenCalled();
        expect(error).not.toHaveBeenCalled();
    });

    it("stops logging a flood after 60 lines, says so once, and logs again the next minute", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        const app = testApp();
        for (let i = 0; i < MAX_REPORTS_LOGGED_PER_MINUTE + 5; i++)
            expect((await post(app, report())).status).toBe(204);
        expect(MAX_REPORTS_LOGGED_PER_MINUTE).toBe(60);
        expect(warn).toHaveBeenCalledTimes(61);
        expect(warn.mock.calls[60]?.[0]).toBe("[csp] too many reports, not all of this minute are logged");

        vi.setSystemTime(Date.now() + 60_000);
        await post(app, report());
        expect(warn).toHaveBeenCalledTimes(62);
        expect(warn.mock.calls[61]?.[0]).toContain("[csp] violation");
    });

    it("leaves room for everyone else when one visitor floods it", async () => {
        const app = testApp();
        for (let i = 0; i < 70; i++) await post(app, report()).set("X-Forwarded-For", "203.0.113.7");
        expect(warn).toHaveBeenCalledTimes(MAX_REPORTS_LOGGED_PER_VISITOR + 1); // and the line that says so
        await post(app, report()).set("X-Forwarded-For", "203.0.113.8");
        expect(warn.mock.lastCall?.[0]).toContain("[csp] violation");
        expect(warn).toHaveBeenCalledTimes(MAX_REPORTS_LOGGED_PER_VISITOR + 2);
    });

    it("is answered here, never forwarded to the backend", async () => {
        const res = await post(testApp({ mockAuth: false }), report()); // nothing listens at apiBaseUrl: a proxied call would be a 5xx
        expect(res.status).toBe(204);
    });
});
