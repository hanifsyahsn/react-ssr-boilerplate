// @vitest-environment node
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import pkg from "../../package.json";

// AD-04. A CI file that lost one of these still shows a green tick, so nobody would notice.
const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");
const workflows = readdirSync(path.join(root, ".github/workflows")).filter((file) => /\.ya?ml$/.test(file));

/** Each job's own lines, by its name. */
function jobsOf(yaml: string): Record<string, string> {
    const [, name, ...rest] = yaml.slice(yaml.indexOf("\njobs:\n") + "\njobs:".length).split(/\n {2}([\w-]+):\n/);
    const jobs: Record<string, string> = { [name]: rest[0] };
    for (let i = 1; i < rest.length; i += 2) jobs[rest[i]] = rest[i + 1];
    return jobs;
}

describe.each(workflows)("CI: %s", (file) => {
    const yaml = read(`.github/workflows/${file}`);

    it("runs on every push and pull request", () => {
        expect(yaml).toMatch(/^on:\n {2}push:\n {2}pull_request:\n(?! {4})/m); // on all branches and files, no filter
    });

    it("can only read the code: a package or an action that turns bad can't change the repo", () => {
        expect(yaml).toMatch(/^permissions:\n {2}contents: read\n\n/m);
        expect(yaml.match(/permissions:/g)).toHaveLength(1); // no job asks for more
        const checkouts = yaml.match(/uses: actions\/checkout@/g) ?? [];
        expect(yaml.match(/persist-credentials: false/g)).toHaveLength(checkouts.length);
    });

    it("runs actions from one exact commit: a tag can be moved to other code", () => {
        const actions = [...yaml.matchAll(/uses: (.+)$/gm)].map((match) => match[1]);
        expect(actions.length).toBeGreaterThan(0);
        for (const action of actions) expect(action).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
    });

    it("stops a job that hangs", () => {
        for (const [name, job] of Object.entries(jobsOf(yaml)))
            expect(job, name).toMatch(/^ {4}timeout-minutes: \d+$/m);
    });
});

describe("what CI checks", () => {
    const jobs = jobsOf(read(".github/workflows/ci.yml"));

    it.each([
        ["check", ["lint", "format:check", "typecheck", "test:coverage", "build", "check:size"]],
        ["e2e", ["test:e2e"]],
        ["image", ["check:image"]],
        ["secrets", ["check:secrets"]],
        ["new-repo", ["check:new-repo"]],
    ])("the job %s runs %j, each a script of this repo, and a failure is never waved through", (name, scripts) => {
        const run = [...jobs[name].matchAll(/^ {6}- run: npm run (\S+)$/gm)].map((match) => match[1]);
        expect(run).toEqual(scripts);
        for (const script of scripts) expect(pkg.scripts).toHaveProperty([script]);
        expect(jobs[name]).not.toMatch(/continue-on-error|\|\| true/);
    });

    it("Jenkins, for a repo on another Git server, runs the same scripts, and a failure is never waved through", () => {
        const jenkinsfile = read("Jenkinsfile");
        const run = [...jenkinsfile.matchAll(/^ +check\('(\S+)'\)$/gm)].map((match) => match[1]);
        const audit = [...read(".github/workflows/audit.yml").matchAll(/run: npm run (\S+)$/gm)].map(
            (match) => match[1]
        );
        const here = ["check", "e2e", "image", "secrets"].flatMap((name) =>
            [...jobs[name].matchAll(/run: npm run (\S+)$/gm)].map((match) => match[1])
        );
        expect(run).toEqual([...here, ...audit]);
        // Every one runs, also after a red one, and the build is red at the end.
        expect(jenkinsfile.match(/catchError\(.*\)/g)).toEqual(
            Array(2).fill("catchError(buildResult: 'FAILURE', stageResult: 'FAILURE')")
        );
        expect(jenkinsfile).not.toMatch(/\|\| true/);
    });

    it("Jenkins never puts a password into a command itself: it would stand in the build's log", () => {
        const parts = read("Jenkinsfile").split("'''"); // every second one is a script in single quotes: left to the shell
        expect(parts.filter((_, i) => i % 2 === 1).join("")).toMatch(/bot\$\{TG_TOKEN\}\//);
        expect(parts.filter((_, i) => i % 2 === 0).join("")).not.toMatch(/\$\{?TG_/);
    });

    it("a newer push stops the older run, but every commit on master, development and production keeps its result", () => {
        const [, kept] =
            /^concurrency:\n {2}group: ci-\$\{\{ contains\(fromJSON\('(\[.+\])'\), github\.ref\) && github\.run_id \|\| github\.ref \}\}\n {2}cancel-in-progress: true\n/m.exec(
                read(".github/workflows/ci.yml")
            ) as RegExpExecArray;
        expect(JSON.parse(kept)).toEqual(["refs/heads/master", "refs/heads/development", "refs/heads/production"]);
    });

    it("the image check takes no container's name, port or nginx file from the shell it runs in", () => {
        const forgotten = /^unset (.+)$/m.exec(read("scripts/check-image.sh"))?.[1].split(" ") ?? [];
        const names = (file: string, pattern: RegExp) => [...read(file).matchAll(pattern)].map((match) => match[1]);
        const settings = [
            ...names("docker-compose.yml", /\$\{([A-Z_]+)/g).filter((name) => name !== "VERSION"), // the scripts set it
            ...names("deploy.sh", /\$\(setting ([A-Z_]+)/g),
            ...["HEALTH_TIMEOUT", "COMPOSE_PROJECT_NAME", "COMPOSE_FILE", "COMPOSE_PROFILES", "COMPOSE_ENV_FILES"],
        ];
        expect(settings).toEqual(expect.arrayContaining(["APP_NAME", "LOCAL_PORT", "NGINX_UPSTREAM_FILE"]));
        expect(settings.filter((name) => !forgotten.includes(name))).toEqual([]);
    });

    it("the search for secrets sees the whole history", () => {
        expect(jobs.secrets).toMatch(/^ {10}fetch-depth: 0\b/m);
    });

    it("the search for secrets never prints one, and runs one exact image", () => {
        const script = read("scripts/check-secrets.sh");
        expect(script).toMatch(/ --redact\b/);
        expect(script).toMatch(/^IMAGE=\S+@sha256:[0-9a-f]{64}$/m);
    });

    // With a `docker` that only says what gitleaks would. Not on Windows, where `bash` may be another system's.
    describe.skipIf(process.platform === "win32")("the search for secrets", () => {
        function search({ says, code, shallow = false }: { says: string; code: number; shallow?: boolean }) {
            const bin = mkdtempSync(path.join(tmpdir(), "fake-docker-"));
            try {
                const program = (name: string, lines: string) =>
                    writeFileSync(path.join(bin, name), `#!/bin/sh\n${lines}\n`, { mode: 0o755 });
                program("docker", `printf '${says}\\n'\nexit ${code}`);
                program("git", `echo ${shallow}`);
                return spawnSync("bash", [path.join(root, "scripts/check-secrets.sh")], {
                    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
                    encoding: "utf8",
                });
            } finally {
                rmSync(bin, { recursive: true });
            }
        }

        it.each([
            ["83 commits scanned.\\nno leaks found", 0, 0],
            ["1 commits scanned.\\nno leaks found", 0, 0],
            ["fatal: not a git repository\\n0 commits scanned.\\nno leaks found", 0, 2],
            ["no leaks found", 0, 2],
            ["83 commits scanned.\\nleaks found: 1", 1, 1],
            ["Cannot connect to the Docker daemon", 125, 125],
        ])("passes only when it has read commits: %j, exit %i -> %i", (says, code, expected) => {
            const { status, stdout } = search({ says, code });
            expect(status).toBe(expected);
            expect(stdout).toContain(says.split("\\n")[0]);
        });

        it("refuses a repo with only part of its history", () => {
            expect(search({ says: "1 commits scanned.", code: 0, shallow: true }).status).toBe(2);
        });
    });

    it("the scripts it calls are there", () => {
        for (const name of ["check:image", "check:secrets", "check:new-repo"] as const) {
            const file = pkg.scripts[name].replace(/^bash /, "");
            expect(existsSync(path.join(root, file)), file).toBe(true);
        }
    });
});
