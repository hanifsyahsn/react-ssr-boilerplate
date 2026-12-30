// @vitest-environment node
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pkg from "../../package.json";

// `npm run new-repo` (scripts/new-repo.js), on this repo as it is. That the new repo also passes its own checks and
// builds is a CI job of its own (scripts/check-new-repo.sh): too slow for here.
const require = createRequire(import.meta.url);
const { run } = require("../../scripts/new-repo.js") as {
    run: (options: { args: string[]; source: string; cwd: string; log: (line: string) => void }) => number;
};
const source = path.resolve(__dirname, "../..");
const folder = mkdtempSync(path.join(tmpdir(), "new-repo-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

function newRepo(...args: string[]) {
    const lines: string[] = [];
    const code = run({ args, source, cwd: folder, log: (line) => lines.push(line) });
    return { code, output: lines.join("\n") };
}
const git = (repo: string, ...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });

describe("a new repo", () => {
    const repo = path.join(folder, "leave-planner");
    const read = (file: string) => readFileSync(path.join(repo, file), "utf8");
    let output: string;
    let staged: string[];

    beforeAll(() => {
        const made = newRepo("leave-planner", "--title", "Leave Planner", "--short-name", "Leave", "--as-is");
        expect(made.output).toContain("Created leave-planner");
        expect(made.code).toBe(0);
        output = made.output;
        staged = git(repo, "ls-files").trim().split("\n");
    }, 60_000); // some 270 files copied and staged, slow on a busy Windows machine

    it("has the app's name everywhere a user or npm sees one, and starts at 0.0.1", () => {
        const own = { name: "leave-planner", version: "0.0.1" };
        expect(JSON.parse(read("package.json"))).toMatchObject({ ...own, description: "Leave Planner, a web app" });
        const lock = JSON.parse(read("package-lock.json"));
        expect(lock).toMatchObject(own);
        expect(lock.packages[""]).toMatchObject(own);
        expect(read("src/pageTitle.ts")).toContain('SITE_NAME = "Leave Planner"');
        expect(read("src/pageTitle.ts")).toContain('SITE_DESCRIPTION = "Leave Planner, a web app"');
        expect(JSON.parse(read("public/manifest.webmanifest"))).toMatchObject({
            name: "Leave Planner",
            short_name: "Leave",
            description: "Leave Planner, a web app",
        });
        expect(read("README.md")).toMatch(/^# Leave Planner\n/);
    });

    it("calls itself a boilerplate nowhere, except where the log book says what it was made from", () => {
        const files = staged.filter((file) => /boilerplate/i.test(read(file)));
        expect(files).toEqual(["LOGBOOK.md"]);
        const from = `boilerplate ${pkg.version} (${git(source, "rev-parse", "--short", "HEAD").trim()})`;
        expect(read("LOGBOOK.md")).toContain(`**Created from ${from}**`);
        expect(read("LOGBOOK.md").match(/^## /gm)).toHaveLength(1);
    });

    it("has no About page and calls no other site for it", () => {
        expect(existsSync(path.join(repo, "src/pages/about"))).toBe(false);
        for (const file of ["src/routes.ts", "src/pages/App.tsx", "src/server/csp.ts", "src/server/csp.test.ts"])
            expect(read(file), file).not.toMatch(/About|jsonplaceholder/);
    });

    it("leaves out what makes new repos, in the CI too", () => {
        expect(staged.filter((file) => /new-?repo/i.test(file))).toEqual([]);
        const files = ["package.json", ".github/workflows/ci.yml", "src/test/ci.test.ts", "README.md", "CLAUDE.md"];
        for (const file of files) expect(read(file), file).not.toContain("new-repo");
        expect(read("src/test/ci.test.ts")).toContain('"check:image", "check:secrets"] as const');
        expect(read(".github/workflows/ci.yml")).toMatch(/npm run check:secrets\n$/);
    });

    it("names no commit of the old history", () => {
        expect(read(".gitleaksignore")).toMatch(/^(# .+\n){2}$/);
        expect(staged).not.toContain(".git-blame-ignore-revs");
    });

    it("keeps the notes for tools in the folder and out of git", () => {
        const local = /^(\.claude|\.agent|docs)\/|^(CLAUDE|AGENTS|GEMINI)\.md$/;
        expect(staged.filter((file) => local.test(file))).toEqual([]);
        expect(read("CLAUDE.md")).toContain("Leave Planner, a React SSR app");
        const rules = readdirSync(path.join(repo, ".claude/rules"));
        expect(rules).toEqual(expect.arrayContaining(["boilerplate-architecture.md", "boilerplate-alignment.md"]));
        for (const own of ["architecture-decisions.md", "derived-repos.md", "new-repo.md"])
            expect(rules).not.toContain(own);
    });

    it("has no file that points to a note that isn't in git", () => {
        for (const file of staged.filter((name) => !/\.(woff2|png|ico)$/.test(name) && name !== ".gitignore"))
            expect(read(file), file).not.toMatch(/\.claude\/|CLAUDE\.md/);
    });

    it("can run its scripts on a server, also when it was made on Windows", () => {
        for (const line of git(repo, "ls-files", "-s", "--", "*.sh").trim().split("\n"))
            expect(line).toMatch(/^100755 /);
    });

    it("is on development with everything staged and nothing committed, and the next steps are said", () => {
        expect(git(repo, "branch", "--show-current").trim()).toBe("development");
        const states = git(repo, "status", "--porcelain").trimEnd().split("\n");
        expect(states.filter((line) => !line.startsWith("A  "))).toEqual([]);
        expect(() => execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { stdio: "ignore" })).toThrow();
        expect(output).toContain(`git commit -m "[development][0.0.1] Create from boilerplate ${pkg.version}"`);
    });

    it("is never written over: a folder with something in it is refused", () => {
        const before = read("README.md");
        const { code, output: said } = newRepo("leave-planner", "--title", "Other", "--as-is");
        expect(code).toBe(1);
        expect(said).toContain("not an empty folder");
        expect(read("README.md")).toBe(before);
    });
});

describe("a repo that no longer fits the script", () => {
    it("stops it halfway and says so; what git doesn't know, like .env, is not copied", () => {
        const other = path.join(folder, "other");
        mkdirSync(other);
        git(other, "init", "--quiet");
        writeFileSync(path.join(other, "package.json"), '{ "version": "1.0.0", "scripts": {} }');
        git(other, "add", "package.json");
        git(
            other,
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@example.com",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "-qm",
            "x"
        );
        writeFileSync(path.join(other, ".env"), "SECRET=1");
        const lines: string[] = [];
        const args = ["../halfway", "--title", "Some App"];
        expect(run({ args, source: other, cwd: other, log: (line) => lines.push(line) })).toBe(2);
        expect(lines.join("\n")).toMatch(
            /^Stopped halfway: .*package-lock\.json[\s\S]*Delete .*halfway before the next try/
        );
        expect(readdirSync(path.join(folder, "halfway"))).toEqual(["package.json"]);
    });
});

describe("a call that is not right writes nothing", () => {
    it.each([
        ["no title", ["some-app"], "the title is missing"],
        ["no folder", ["--title", "Some App"], "the folder or"],
        ["an empty title", ["some-app", "--title", " "], "title or the short name is empty"],
        ["an empty short name", ["some-app", "--title", "Some App", "--short-name", ""], "short name is empty"],
        ["a name npm refuses", ["Some App", "--title", "Some App"], "can't be a package name"],
        ["a title that would need escaping", ["some-app", "--title", 'A "B" <C>'], "leave < > &"],
        [
            "a description that would need escaping",
            ["some-app", "--title", "Some App", "--description", 'For "us"'],
            'leave " and',
        ],
        [
            "a description too long for one line of code",
            ["some-app", "--title", "Some App", "--description", "x".repeat(81)],
            "80 characters at most",
        ],
        ["an empty description", ["some-app", "--title", "Some App", "--description", " "], "description is empty"],
        ["a name too long for a home screen", ["some-app", "--title", "Some Longer Name"], "give --short-name"],
        ["an option that doesn't exist", ["some-app", "--title", "Some App", "--tilte", "x"], "--tilte"],
        ["a folder inside this repo", [path.join(source, "some-app"), "--title", "Some App"], "inside this one"],
        [
            "one whose name starts with two dots",
            [path.join(source, "..x/some-app"), "--title", "Some App"],
            "inside this one",
        ],
    ])("%s", (_case, args, problem) => {
        const before = readdirSync(folder);
        const { code, output } = newRepo(...args, "--as-is");
        expect(code).toBe(1);
        expect(output).toContain(problem);
        expect(output).toContain("Usage: npm run new-repo");
        expect(readdirSync(folder)).toEqual(before);
        expect(existsSync(path.join(source, "some-app"))).toBe(false);
    });

    it("changes that are not committed: the log book would name a commit the copy is not", () => {
        const clone = path.join(folder, "clone");
        mkdirSync(clone);
        git(clone, "init", "--quiet");
        writeFileSync(path.join(clone, "file.txt"), "new");
        git(clone, "add", "file.txt");
        const lines: string[] = [];
        const args = ["../from-clone", "--title", "Some App"];
        expect(run({ args, source: clone, cwd: clone, log: (line) => lines.push(line) })).toBe(1);
        expect(lines.join("\n")).toContain("not committed");
        expect(existsSync(path.join(folder, "from-clone"))).toBe(false);
    });
});
