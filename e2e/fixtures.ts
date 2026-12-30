import { type ChildProcess, spawn } from "node:child_process";
import { type AddressInfo, createServer } from "node:net";
import path from "node:path";
import { test as base, expect, type Page } from "@playwright/test";
import { DUMMY_CREDENTIALS, MOCK_LOGIN_CODE } from "../src/server/mockAuth";

const ROOT = path.resolve(__dirname, "..");

async function freePort(): Promise<number> {
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, resolve));
    const { port } = probe.address() as AddressInfo;
    await new Promise((resolve) => probe.close(resolve));
    return port;
}

/** Every key the server reads is set here, so a developer's own `.env` never changes what is tested. */
function serverEnv(port: number): NodeJS.ProcessEnv {
    return {
        ...process.env,
        NODE_ENV: "production",
        PORT: String(port),
        API_BASE_URL: "http://127.0.0.1:9", // nothing listens there: the mock answers, no real backend is reached
        MOCK_AUTH: "true",
        ALLOW_MOCK_AUTH_IN_PRODUCTION: "true",
        LIVE_RELOAD: "off",
        CSP_REPORT_ONLY: "",
    };
}

interface RunningServer {
    url: string;
    /** Everything the server has printed so far. */
    output: () => string;
}

async function startServer(): Promise<RunningServer & { stop: () => Promise<void> }> {
    const port = await freePort();
    const url = `http://localhost:${port}`;
    const output: string[] = [];
    const server: ChildProcess = spawn(
        process.execPath,
        ["--enable-source-maps", "--require", "./e2e/keepConnections.cjs", "dist/server/server.js"],
        { cwd: ROOT, env: serverEnv(port) }
    );
    server.stdout?.on("data", (chunk) => output.push(String(chunk)));
    server.stderr?.on("data", (chunk) => output.push(String(chunk)));
    const exited = new Promise<void>((resolve) => server.once("exit", () => resolve()));
    const stop = async () => {
        if (server.exitCode === null) server.kill();
        await exited;
    };
    for (let tries = 0; tries < 100 && server.exitCode === null; tries++) {
        const up = await fetch(`${url}/healthz`).then(
            (res) => res.ok,
            () => false
        );
        if (up) return { url, output: () => output.join(""), stop };
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await stop();
    throw new Error(`The server didn't start:\n${output.join("")}`);
}

/**
 * What must never happen on any page, whatever a test is about: a script error (React reports a hydration mismatch as
 * one), anything on the console, something the page policy (AD-40) blocks, a request to another site (AD-03).
 */
async function watch(page: Page, origin: string): Promise<string[]> {
    const problems: string[] = [];
    await page.addInitScript(() => {
        document.addEventListener("securitypolicyviolation", (event) => {
            console.error(`blocked by the page policy: ${event.violatedDirective} ${event.blockedURI}`);
        });
    });
    page.on("pageerror", (error) => problems.push(`script error: ${error.message}`));
    page.on("console", (message) => {
        if (message.type() !== "error" && message.type() !== "warning") return;
        // The browser's own line about a 4xx answer (a wrong password, a page that doesn't exist): each test checks
        // what the user sees instead.
        if (/^Failed to load resource: the server responded with a status of 4\d\d/.test(message.text())) return;
        problems.push(`console ${message.type()}: ${message.text()}`);
    });
    await page.route(
        (url) => /^https?:$/.test(url.protocol) && url.origin !== origin,
        async (route) => {
            problems.push(`request to another site: ${route.request().url()}`);
            await route.abort();
        }
    );
    return problems;
}

export const test = base.extend<{ problems: string[] }, { server: RunningServer }>({
    server: [
        // biome-ignore lint/correctness/noEmptyPattern: Playwright reads what a fixture needs from this pattern
        async ({}, use) => {
            const { stop, ...server } = await startServer();
            try {
                await use(server);
            } finally {
                await stop();
            }
        },
        { scope: "worker" },
    ],
    baseURL: async ({ server }, use) => use(server.url),
    problems: [
        async ({ page, server }, use) => {
            const problems = await watch(page, server.url);
            await use(problems);
            expect(problems, "problems on the page").toEqual([]);
        },
        { auto: true },
    ],
});

export { expect };

export const DEMO = { ...DUMMY_CREDENTIALS, code: MOCK_LOGIN_CODE };

/** Waits until React has taken over the page (AD-11): before that a tap is only remembered, for later. */
export async function hydrated(page: Page): Promise<void> {
    await page.waitForFunction(() => {
        const nav = document.querySelector("nav");
        const waiting = document.getElementById("server-loader");
        return nav !== null && waiting === null && Object.keys(nav).some((key) => key.startsWith("__reactFiber$"));
    });
}

export async function open(page: Page, url: string): Promise<void> {
    await page.goto(url);
    await hydrated(page);
}

export async function submitPassword(page: Page, password = DEMO.password): Promise<void> {
    await page.getByLabel("Email").fill(DEMO.email);
    await page.getByRole("textbox", { name: "Password" }).fill(password);
    await page.getByRole("button", { name: "Log in" }).click();
}

export async function submitCode(page: Page, code = DEMO.code): Promise<void> {
    await page.getByLabel("Sign-in code").fill(code);
    await page.getByRole("button", { name: "Verify" }).click();
}

/** The whole two-step sign-in (AD-26), on a login page that is already open. */
export async function signIn(page: Page): Promise<void> {
    await submitPassword(page);
    await submitCode(page);
    await expect(page.getByRole("button", { name: "Logout" })).toBeVisible();
    // The login page stays on screen until the next page's own file is here.
    await expect(page.getByRole("heading", { level: 1, name: "Login" })).toHaveCount(0);
}
