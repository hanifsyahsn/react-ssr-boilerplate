import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { expect, open, test } from "./fixtures";

// AD-43: the whole way, from an error in a real browser to the line in the server's log.

/** The `[client]` lines of the server's log that hold `text`, once there is one. */
async function loggedErrors(output: () => string, text: string): Promise<Record<string, string>[]> {
    const lines = () =>
        output()
            .split("\n")
            .filter((line) => line.includes("[client]") && line.includes(text));
    await expect.poll(() => lines().length).toBeGreaterThan(0);
    return lines().map((line) => JSON.parse(line));
}

/**
 * Playwright's WebKit now and then sends a beacon without its body (1 in 50) while requests go through the test, as
 * the guard against other sites in fixtures.ts makes them do. Real browsers have nothing in between.
 */
const sendDirectly = (page: Page) => page.unrouteAll();

const throwLater = (page: Page, message: string) =>
    page.evaluate((text) => {
        setTimeout(() => {
            throw new Error(text);
        });
    }, message);

test("an error in the page ends up in the server's log once, without the page's query", async ({
    page,
    server,
    problems,
}) => {
    await open(page, "/auth/login?next=/account/devices");
    await sendDirectly(page);
    await throwLater(page, "e2e uncaught");
    const lines = await loggedErrors(server.output, "e2e uncaught");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
        level: "ERROR",
        msg: "[client] error",
        kind: "error",
        err: "Error: e2e uncaught",
        page: "/auth/login",
    });
    expect(lines[0]?.request_id).toBeTruthy();
    expect(lines[0]?.browser).toContain("Mozilla");
    // The error was on purpose: the guard in the fixture must have seen it, and nothing else.
    expect(problems.splice(0)).toEqual(["script error: e2e uncaught"]);
});

/** The app behind a server that breaks its bundle: Playwright's own way to change an answer is what loses beacons. */
async function withBrokenBundle(app: string): Promise<{ url: string; stop: () => void }> {
    const front = http.createServer((req, res) => {
        if (req.url?.startsWith("/_app/bundle.")) {
            res.setHeader("Content-Type", "text/javascript");
            res.end('throw new Error("e2e broken bundle");');
            return;
        }
        const call = http.request(app + req.url, { method: req.method, headers: req.headers }, (answer) => {
            res.writeHead(answer.statusCode ?? 502, answer.headers);
            answer.pipe(res);
        });
        call.on("error", () => res.destroy());
        req.pipe(call);
    });
    await new Promise<void>((resolve) => front.listen(0, resolve));
    const stop = () => {
        front.closeAllConnections();
        front.close();
    };
    return { url: `http://localhost:${(front.address() as AddressInfo).port}`, stop };
}

test("a bundle that breaks before React runs is reported too", async ({ page, server, problems }) => {
    const broken = await withBrokenBundle(server.url);
    try {
        await sendDirectly(page);
        await page.goto(broken.url);
        const lines = await loggedErrors(server.output, "e2e broken bundle");
        expect(lines[0]).toMatchObject({ kind: "error", err: "Error: e2e broken bundle", page: "/" });
        expect(problems.splice(0)).toEqual(["script error: e2e broken bundle"]);
    } finally {
        broken.stop();
    }
});
