import { type ChildProcess, spawn } from "node:child_process";
import {
    cpSync,
    existsSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    symlinkSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";

// `npm run dev` with a tab open, in a copy of the project: the saves here never touch the real files.

const ROOT = path.resolve(__dirname, "..");
const LOGIN = "src/pages/login/LoginPage.tsx";

test.skip(({ browserName }) => browserName !== "chromium", "a developer's tool: one browser will do");
test.describe.configure({ mode: "serial" });

let folder: string;
let url: string;
let server: ChildProcess;
let output = "";

/** Saves `file` with `from` changed to `to`. */
function save(file: string, from: string, to: string): void {
    const full = path.join(folder, file);
    const code = readFileSync(full, "utf8");
    expect(code, `${file} no longer has this text`).toContain(from);
    writeFileSync(full, code.replace(from, to));
}

test.beforeAll(async () => {
    test.setTimeout(180_000);
    folder = mkdtempSync(path.join(os.tmpdir(), "hot-"));
    cpSync(path.join(ROOT, "src"), path.join(folder, "src"), { recursive: true });
    cpSync(path.join(ROOT, "public"), path.join(folder, "public"), { recursive: true });
    cpSync(path.join(ROOT, "scripts"), path.join(folder, "scripts"), { recursive: true });
    for (const file of readdirSync(ROOT)) {
        if (/^(webpack\..*|babel\.config|postcss\.config)\.js$|^(package|tsconfig)\.json$/.test(file)) {
            cpSync(path.join(ROOT, file), path.join(folder, file));
        }
    }
    // Tailwind looks for class names in every file git doesn't ignore: without this in dist/ too, and each build sets off
    // the next one.
    cpSync(path.join(ROOT, ".gitignore"), path.join(folder, ".gitignore"));
    symlinkSync(path.join(ROOT, "node_modules"), path.join(folder, "node_modules"), "junction");

    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, resolve));
    const { port } = probe.address() as AddressInfo;
    await new Promise((resolve) => probe.close(resolve));
    url = `http://localhost:${port}`;
    server = spawn(process.execPath, ["scripts/dev.js"], {
        cwd: folder,
        env: {
            ...process.env,
            PORT: String(port),
            API_BASE_URL: "http://127.0.0.1:9",
            MOCK_AUTH: "true",
            LIVE_RELOAD: "",
            CSP_REPORT_ONLY: "",
            METRICS_ADDRESS: "",
        },
    });
    for (const stream of [server.stdout, server.stderr]) stream?.on("data", (chunk) => (output += chunk));
    const up = () =>
        fetch(`${url}/healthz`)
            .then((res) => res.ok)
            .catch(() => false);
    const giveUp = Date.now() + 150_000;
    while (!(await up())) {
        if (server.exitCode !== null || Date.now() > giveUp) throw new Error(`npm run dev doesn't start:\n${output}`);
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
    // Files this new make webpack build once more, and the server start again: only then is it quiet.
    let seen = "";
    await expect
        .poll(
            () => {
                const quiet = output === seen;
                seen = output;
                return quiet;
            },
            { intervals: [3000] }
        )
        .toBe(true);
});

test.afterAll(async () => {
    if (server?.exitCode === null) {
        const gone = new Promise((resolve) => server.once("exit", resolve));
        server.kill();
        await gone;
    }
    // The link first: only the link, never what it points to.
    if (folder) {
        if (existsSync(path.join(folder, "node_modules"))) unlinkSync(path.join(folder, "node_modules"));
        rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    }
});

/** The login page with something typed, and how often it was loaded since. */
async function openAndType(page: Page): Promise<{ loads: () => number }> {
    let loads = 0;
    await page.goto(`${url}/auth/login`);
    await page.waitForFunction(() => window.__reactListening === true && document.readyState === "complete");
    page.on("request", (request) => {
        if (request.isNavigationRequest()) loads++;
    });
    await page.getByLabel("Email").fill("typed@example.com");
    return { loads: () => loads };
}

test("a saved component, stylesheet and page frame show in the open tab, and what was typed stays", async ({
    page,
}) => {
    const { loads } = await openAndType(page);

    save(LOGIN, "\n            <h1>Login</h1>", '\n            <h1 className="pt-[13px]">Sign in here</h1>');
    const heading = page.getByRole("heading", { name: "Sign in here" });
    await expect(heading).toBeVisible();
    await expect(heading).toHaveCSS("padding-top", "13px"); // a class no page had before: the stylesheet is new too

    save("src/styles/global.css", "body {", "body {\n    outline: 3px solid rgb(1, 2, 3);");
    await expect(page.locator("body")).toHaveCSS("outline-color", "rgb(1, 2, 3)");

    save("src/pages/App.tsx", "<footer>Version ", "<footer>This is version ");
    await expect(page.getByText("This is version")).toBeVisible();

    await expect(page.getByLabel("Email")).toHaveValue("typed@example.com");
    expect(loads()).toBe(0);
    await expect(page.locator('link[rel="stylesheet"]')).toHaveCount(1);
    expect(output, "blocked by the page's own policy").not.toContain("[csp]");

    // The server sends the same page: loading it now changes nothing, and React has nothing to complain about.
    const problems: string[] = [];
    page.on("console", (message) => {
        if (/hydrat/i.test(message.text())) problems.push(message.text());
    });
    await page.reload();
    await expect(heading).toBeVisible();
    await page.waitForFunction(() => window.__reactListening === true);
    expect(problems).toEqual([]);
});

test("a mistake keeps the page as it is, and once it is mended what was typed is still there", async ({ page }) => {
    const { loads } = await openAndType(page);
    save(LOGIN, "Sign in here</h1>", "Sign in here");
    await expect.poll(() => output).toContain("[dev] not built.");
    await expect(page.getByLabel("Email")).toHaveValue("typed@example.com");
    save(LOGIN, "Sign in here", "Sign in again</h1>");
    await expect(page.getByRole("heading", { name: "Sign in again" })).toBeVisible();
    await expect(page.getByLabel("Email")).toHaveValue("typed@example.com");
    expect(loads()).toBe(0);
});

test("a change undone, made anew and changed again shows each time", async ({ page }) => {
    const { loads } = await openAndType(page);
    const heading = page.locator("h1");
    let shown = "Sign in again";
    for (const next of ["First try", "Sign in again", "Second try", "Sign in again", "First try", "Sign in again"]) {
        save(LOGIN, `${shown}</h1>`, `${next}</h1>`);
        await expect(heading).toHaveText(next);
        shown = next;
    }
    await expect(page.getByLabel("Email")).toHaveValue("typed@example.com");
    expect(loads()).toBe(0);
});

test("what can't be swapped loads the page again: the store, and code of the server", async ({ page }) => {
    const { loads } = await openAndType(page);
    save("src/store/index.ts", "export const createStore", "export const added = 1;\nexport const createStore");
    await expect.poll(loads).toBe(1);
    await expect(page.getByLabel("Email")).toHaveValue("");
    await page.waitForFunction(() => window.__reactListening === true && document.readyState === "complete");
    save("src/server/healthz.ts", 'status: "up"', 'status: "up and running"');
    await expect.poll(loads).toBe(2);
});
