// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from "node:fs";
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
        ["check", ["lint", "format:check", "typecheck", "test:coverage", "build"]],
        ["e2e", ["test:e2e"]],
        ["image", ["check:image"]],
        ["secrets", ["check:secrets"]],
    ])("the job %s runs %j, each a script of this repo, and a failure is never waved through", (name, scripts) => {
        const run = [...jobs[name].matchAll(/^ {6}- run: npm run (\S+)$/gm)].map((match) => match[1]);
        expect(run).toEqual(scripts);
        for (const script of scripts) expect(pkg.scripts).toHaveProperty([script]);
        expect(jobs[name]).not.toMatch(/continue-on-error|\|\| true/);
    });

    it("a newer push stops the older run, but every commit on master, development and production keeps its result", () => {
        const [, kept] =
            /^concurrency:\n {2}group: ci-\$\{\{ contains\(fromJSON\('(\[.+\])'\), github\.ref\) && github\.run_id \|\| github\.ref \}\}\n {2}cancel-in-progress: true\n/m.exec(
                read(".github/workflows/ci.yml")
            ) as RegExpExecArray;
        expect(JSON.parse(kept)).toEqual(["refs/heads/master", "refs/heads/development", "refs/heads/production"]);
    });

    it("the image check never takes a container's name from the shell it runs in", () => {
        expect(read("scripts/check-image.sh")).toMatch(
            /^unset APP_NAME COMPOSE_PROJECT_NAME LOCAL_PORT DOCKER_NETWORK COMPOSE_FILE COMPOSE_PROFILES COMPOSE_ENV_FILES$/m
        );
    });

    it("the search for secrets sees the whole history", () => {
        expect(jobs.secrets).toMatch(/^ {10}fetch-depth: 0\b/m);
    });

    it("the search for secrets never prints one, and runs one exact image", () => {
        const script = read("scripts/check-secrets.sh");
        expect(script).toMatch(/ --redact\b/);
        expect(script).toMatch(/^IMAGE=\S+@sha256:[0-9a-f]{64}$/m);
    });

    it("the scripts it calls are there", () => {
        for (const name of ["check:image", "check:secrets"] as const) {
            const file = pkg.scripts[name].replace(/^bash /, "");
            expect(existsSync(path.join(root, file)), file).toBe(true);
        }
    });
});
