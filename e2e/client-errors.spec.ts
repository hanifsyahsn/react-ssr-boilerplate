import { readFileSync, readdirSync } from "node:fs";
import http from "node:http";
import { SourceMap } from "node:module";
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

/** Waits for it: WebKit may tell of the error only after the server has logged it. Anything else fails the test. */
async function takeOut(problems: string[], expected: RegExp): Promise<void> {
    await expect.poll(() => problems).toEqual([expect.stringMatching(expected)]);
    problems.splice(0);
}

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
    await takeOut(problems, /^script error: e2e uncaught$/);
});

test("an error in our own code is logged with the file and line we wrote, not the minified one", async ({
    page,
    server,
    problems,
}) => {
    await open(page, "/");
    await sendDirectly(page);
    // Something the app calls itself on a page change, so the error comes out of the built script.
    await page.evaluate(() => {
        window.scrollTo = () => {
            throw new Error("e2e own code");
        };
    });
    await page.getByRole("navigation").getByRole("link", { name: "Login" }).click();
    const [line] = await loggedErrors(server.output, "e2e own code");
    expect(line?.stack).toMatch(/\bsrc\/components\/page-change\/index\.tsx:\d+:\d+/);
    expect(line?.stack).not.toContain("/_app/bundle.");
    await takeOut(problems, /e2e own code/);
});

test("the built scripts have a place in our files from start to end, so no error names the wrong one", () => {
    // A minifier can lose the places of half a page without a word; every error there would name the last line it kept.
    const LONGEST_WITHOUT_PLACE = 2000; // characters; a long text or CSS in the code has only one
    const gaps = readdirSync("dist/source-maps").flatMap((name) => {
        const map = new SourceMap(JSON.parse(readFileSync(`dist/source-maps/${name}`, "utf8")));
        const lines = readFileSync(`dist/client/_app/${name.replace(/\.map$/, "")}`, "utf8").split("\n");
        return lines.flatMap((text, line) => {
            const places = Array.from({ length: Math.ceil(text.length / LONGEST_WITHOUT_PLACE) }, (_, i) => {
                const entry = map.findEntry(line, i * LONGEST_WITHOUT_PLACE);
                return "generatedColumn" in entry && entry.generatedLine === line ? entry.generatedColumn : -1;
            });
            return places
                .filter((place, i) => i > 0 && place === places[i - 1])
                .map((place) => `${name}:${line + 1}:${place}`);
        });
    });
    expect(readdirSync("dist/source-maps").length).toBeGreaterThan(5);
    expect(gaps).toEqual([]);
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
        await takeOut(problems, /^script error: e2e broken bundle$/);
    } finally {
        broken.stop();
    }
});
