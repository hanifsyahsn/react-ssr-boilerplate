// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import pkg from "../../package.json";

// AD-36: the weekly question whether the Node in the Dockerfile has a known hole (scripts/node-release.js). Node's
// list of releases is faked here: tests never ask the real site.
const require = createRequire(import.meta.url);
const { run } = require("../../scripts/node-release.js") as {
    run: (options: {
        dockerfile: () => string;
        releases: () => Promise<unknown>;
        log: (line: string) => void;
    }) => Promise<number>;
};
const read = (file: string) => readFileSync(path.resolve(__dirname, "../..", file), "utf8");

const release = (version: string, security = false) => ({ version, security, date: "2026-12-07" });
const dockerfileOn = (version: string) => `ARG NODE_IMAGE=node:${version}-alpine3.25@sha256:abc\nFROM \${NODE_IMAGE}\n`;

async function check(dockerfile: string, releases: unknown) {
    const lines: string[] = [];
    const code = await run({
        dockerfile: () => dockerfile,
        releases: async () => {
            if (releases instanceof Error) throw releases;
            return releases;
        },
        log: (line) => lines.push(line),
    });
    return { code, output: lines.join("\n") };
}

describe("the Node in the Dockerfile (AD-36)", () => {
    it.each(["v24.9.1", "v24.10.0", "v24.24.0"])(
        "fails when the newer %s fixes a security hole, and names it",
        async (newer) => {
            const { code, output } = await check(dockerfileOn("24.9.0"), [
                release(newer, true),
                release("v24.9.0", true),
            ]);
            expect(code).toBe(1);
            expect(output).toContain(`SECURITY  ${newer} (2026-12-07)`);
        }
    );

    it.each([
        ["it is the newest", [release("v24.10.0", true)]],
        ["the newer one fixes no hole", [release("v24.11.0"), release("v24.10.0")]],
        ["the security release is an older one", [release("v24.10.0"), release("v24.9.9", true)]],
        ["the security release is of another major", [release("v26.1.0", true), release("v24.10.0")]],
    ])("passes when %s", async (_why, releases) => {
        expect(await check(dockerfileOn("24.10.0"), releases)).toEqual({
            code: 0,
            output: expect.stringContaining("passed"),
        });
    });

    it.each([
        ["Node's site can't be reached", dockerfileOn("24.10.0"), new Error("fetch failed"), "fetch failed"],
        ["the list has another form", dockerfileOn("24.10.0"), { releases: [] }, "not in Node's list"],
        [
            "the list no longer says what is a security release",
            dockerfileOn("24.10.0"),
            [{ version: "v24.10.0" }],
            "not in Node's list",
        ],
        [
            "the Dockerfile names no exact version",
            "ARG NODE_IMAGE=node:24-alpine\n",
            [release("v24.10.0")],
            "no exact Node version",
        ],
    ])("never passes when %s", async (_why, dockerfile, releases, reason) => {
        const { code, output } = await check(dockerfile, releases);
        expect(code).toBe(2);
        expect(output).toContain(reason);
    });

    it("reads the version out of this repo's own Dockerfile", async () => {
        const { output } = await check(read("Dockerfile"), []);
        expect(output).toMatch(/Node \d+\.\d+\.\d+ is not in Node's list/);
    });

    it("is asked in CI, next to the dependency audit, also when that one has a finding", () => {
        expect(pkg.scripts["audit:node"]).toBe("node scripts/node-release.js");
        expect(read(".github/workflows/audit.yml")).toMatch(
            /- run: npm run audit:node\r?\n\s+if: \$\{\{ !cancelled\(\) \}\}/
        );
    });
});
