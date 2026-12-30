// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import pkg from "../../package.json";

// AD-38: the look for known holes in the Docker image (scripts/audit-image.js). The scanner's answer is made up here.
const require = createRequire(import.meta.url);
const { run } = require("../../scripts/audit-image.js") as {
    run: (options: {
        scan: () => string;
        exceptions: () => string;
        today: string;
        log: (line: string) => void;
    }) => number;
};
const read = (file: string) => readFileSync(path.resolve(__dirname, "../..", file), "utf8").replace(/\r\n/g, "\n");

const HOLE = "CVE-2026-10001";
const hole = (changes: { id?: string; severity?: string; state?: string; type?: string } = {}) => {
    const { id = HOLE, severity = "High", state = "fixed", type = "apk" } = changes;
    return {
        vulnerability: { id, severity, fix: { state, versions: state === "fixed" ? ["1.2-r9"] : [] } },
        artifact: { name: "some-tool", version: "1.2-r3", type },
    };
};

function check(answer: unknown, exceptions: object[] = []) {
    const lines: string[] = [];
    const code = run({
        scan: () => (typeof answer === "string" ? answer : JSON.stringify(answer)),
        exceptions: () => JSON.stringify(exceptions),
        today: "2026-12-30",
        log: (line) => lines.push(line),
    });
    return { code, text: lines.join("\n") };
}
const image = (...matches: object[]) => ({ distro: { name: "alpine" }, matches });

describe("image audit: which holes fail it", () => {
    it("passes an image without any", () => {
        expect(check(image()).code).toBe(0);
    });

    it.each(["High", "Critical", "Catastrophic"])("fails on a %s one that has a fix, and names both", (severity) => {
        const { code, text } = check(image(hole({ severity })));
        expect(code).toBe(1);
        expect(text).toContain(`BLOCKING  ${HOLE} ${severity} in some-tool 1.2-r3, fixed in 1.2-r9`);
    });

    it.each(["Negligible", "Low", "Medium", "Unknown"])("lets a %s one pass", (severity) => {
        expect(check(image(hole({ severity }))).code).toBe(0);
    });

    it("only tells of one without a fix, once: there is nothing to do yet", () => {
        const { code, text } = check(image(hole({ state: "not-fixed" }), hole({ state: "" })));
        expect(code).toBe(0);
        expect(text.match(new RegExp(HOLE, "g"))).toHaveLength(1);
    });

    it("fails on one with a fix also when the scanner doesn't say in which version", () => {
        const unnamed = hole();
        unnamed.vulnerability.fix.versions = [];
        expect(check(image(unnamed)).code).toBe(1);
    });

    it("leaves the npm packages to the dependency audit, which has its own list of accepted ones", () => {
        expect(check(image(hole({ type: "npm" }))).code).toBe(0);
        expect(check(image(hole({ type: "binary" }))).code).toBe(1); // Node itself
    });
});

describe("image audit: accepted holes", () => {
    const accepted = (changes: object = {}) => [
        { id: HOLE, reason: "not reached", reviewBy: "2027-03-31", ...changes },
    ];

    it("passes one that is accepted, until its review is due", () => {
        expect(check(image(hole()), accepted()).code).toBe(0);
        const late = check(image(hole()), accepted({ reviewBy: "2026-12-29" }));
        expect(late.code).toBe(1);
        expect(late.text).toContain(`OVERDUE   ${HOLE}`);
        const id = "GHSA-aaaa-bbbb-cccc"; // what the scanner calls some of them
        expect(check(image(hole({ id })), accepted({ id })).code).toBe(0);
    });

    it("can't be judged with an entry that has no reason or no real id", () => {
        expect(check(image(), accepted({ reason: " " })).code).toBe(2);
        const wrong = check(image(), accepted({ id: "some-tool" }));
        expect(wrong.code).toBe(2);
        expect(wrong.text).toContain("audit-image-exceptions.json: not a valid id: some-tool");
    });
});

describe("image audit: the scanner itself fails", () => {
    it.each([
        ["no JSON", "failed to load the list of holes"],
        ["an answer of another form", { distro: { name: "alpine" } }],
        ["an image whose system it doesn't know, so it can find nothing", { distro: {}, matches: [] }],
    ])("never passes on %s", (_, answer) => {
        expect(check(answer).code).toBe(2);
    });

    it("never passes when it can't be run", () => {
        const code = run({
            scan: () => {
                throw new Error("docker is not running");
            },
            exceptions: () => "[]",
            today: "2026-12-30",
            log: () => {},
        });
        expect(code).toBe(2);
    });
});

describe("image audit: this repo's setup", () => {
    it("the accepted holes are a valid list", () => {
        const today = "2026-12-30";
        const exceptions = () => read("scripts/audit-image-exceptions.json");
        expect(run({ scan: () => JSON.stringify(image()), exceptions, today, log: () => {} })).toBe(0);
    });

    it("CI runs it on every push and weekly, also after another finding", () => {
        expect(pkg.scripts["audit:image"]).toBe("node scripts/audit-image.js");
        expect(read(".github/workflows/audit.yml")).toMatch(
            /- run: npm run audit:image\n\s+if: \$\{\{ !cancelled\(\) \}\}/
        );
    });

    it("the scanner is one exact image and gets neither Docker nor this folder to read", () => {
        const script = read("scripts/audit-image.js");
        expect(script).toMatch(/^const SCANNER = "\S+@sha256:[0-9a-f]{64}";$/m);
        expect(script).not.toContain("docker.sock");
        const mounts = [...script.matchAll(/"--volume", [`"]([^`"]+)/g)].map((match) => match[1].replace("$", ""));
        expect(mounts).toEqual(["{folder}:/scan:ro", "image-audit-db:/db"]);
    });

    it("the image takes Alpine's fixes again for every version, never from Docker's cache of an older one", () => {
        const [, runtime] = read("Dockerfile").split("\nFROM ").slice(1);
        const [before, after] = runtime.split("apk upgrade --no-cache");
        expect(after).toBeDefined();
        expect(before).toContain("COPY package.json package-lock.json ./");
    });
});

describe("the update bot", () => {
    it("lets a new version wait a week, so one that was tampered with is found before we take it", () => {
        const config = read(".github/dependabot.yml");
        const kinds = config.match(/package-ecosystem:/g) ?? [];
        expect(kinds).toHaveLength(2);
        expect(config.match(/cooldown:\n\s+default-days: 7\n/g)).toHaveLength(kinds.length);
    });
});
