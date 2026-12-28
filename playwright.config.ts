import { defineConfig, devices } from "@playwright/test";

// AD-42: the production build in real browsers. Chromium stands for Chrome and Edge, WebKit for Safari.
// There is no shared `webServer`: the mock backend holds one account and one pending login, so every worker
// starts a server of its own (e2e/fixtures.ts).
export default defineConfig({
    testDir: "e2e",
    globalSetup: "./e2e/checkBuild.ts",
    workers: 2,
    timeout: 30_000,
    // A test that only passes on a second try hides a real problem.
    retries: 0,
    forbidOnly: Boolean(process.env.CI),
    reporter: "list",
    use: { trace: "retain-on-failure" },
    projects: [
        { name: "chromium", use: { ...devices["Desktop Chrome"] } },
        { name: "webkit", use: { ...devices["Desktop Safari"] } },
    ],
});
