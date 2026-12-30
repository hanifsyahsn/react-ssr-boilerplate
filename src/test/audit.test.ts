// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import pkg from "../../package.json";

// AD-38: the dependency audit CI runs on every push and weekly (scripts/audit.js, CommonJS like the webpack configs).
// npm's answer is faked here: tests never ask the real registry.
const require = createRequire(import.meta.url);
const { ALL, run } = require("../../scripts/audit.js") as {
    ALL: object;
    run: (options: {
        audit: (command: string) => string;
        exceptions: () => string;
        today: string;
        log: (line: string) => void;
        scope?: object;
    }) => number;
};

const TODAY = "2026-12-27";
const HIGH = "GHSA-aaaa-bbbb-cccc";
const OTHER = "GHSA-dddd-eeee-ffff";

const advisory = (id: string, severity: string, name = "some-lib") => ({
    source: 1,
    name,
    severity,
    title: `Problem in ${name}`,
    url: `https://github.com/advisories/${id}`,
});
type Via = ReturnType<typeof advisory> | string;
const report = (vulnerabilities: Record<string, { severity: string; via: Via[] }>) =>
    JSON.stringify({ auditReportVersion: 2, vulnerabilities });
const reportOf = (...via: Via[]) => report({ "some-lib": { severity: "high", via } });
const exception = (id: string, changes: Record<string, unknown> = {}) => ({
    id,
    reason: "not reached by this app",
    reviewBy: "2027-03-31",
    ...changes,
});

function audit(npmOutput: string, exceptions: unknown = [], today = TODAY) {
    const lines: string[] = [];
    const code = run({
        audit: () => npmOutput,
        exceptions: () => (typeof exceptions === "string" ? exceptions : JSON.stringify(exceptions)),
        today,
        log: (line) => lines.push(line),
    });
    return { code, output: lines.join("\n") };
}

describe("dependency audit: which advisories fail it (AD-38)", () => {
    it("passes when npm reports nothing", () => {
        expect(audit(report({}))).toEqual({ code: 0, output: expect.stringContaining("passed") });
    });

    it.each(["high", "critical"])("fails on a %s advisory and names it, its package and its link", (severity) => {
        const { code, output } = audit(reportOf(advisory(HIGH, severity)));
        expect(code).toBe(1);
        expect(output).toContain(`BLOCKING  ${HIGH} ${severity} in some-lib`);
        expect(output).toContain(`https://github.com/advisories/${HIGH}`);
    });

    it.each(["info", "low", "moderate"])("passes on a %s advisory", (severity) => {
        expect(audit(reportOf(advisory(HIGH, severity))).code).toBe(0);
    });

    it("fails on a severity it doesn't know, instead of letting it through", () => {
        expect(audit(reportOf(advisory(HIGH, "severe"))).code).toBe(1);
    });

    it("reports an advisory once when other packages only depend on the one that has it", () => {
        const { code, output } = audit(
            report({
                "some-lib": { severity: "high", via: [advisory(HIGH, "high")] },
                "uses-some-lib": { severity: "high", via: ["some-lib"] },
            })
        );
        expect(code).toBe(1);
        expect(output.match(/BLOCKING/g)).toHaveLength(1);
    });

    it("fails on a high advisory that has no GHSA link", () => {
        const { code, output } = audit(reportOf({ ...advisory(HIGH, "high"), source: 42, url: "" }));
        expect(code).toBe(1);
        expect(output).toContain("npm:42");
    });
});

describe("dependency audit: accepted advisories (AD-38)", () => {
    it("passes on a high advisory on the exceptions list, and still shows it", () => {
        const { code, output } = audit(reportOf(advisory(HIGH, "high")), [exception(HIGH)]);
        expect(code).toBe(0);
        expect(output).toContain(`accepted  ${HIGH} (review by 2027-03-31)`);
    });

    it("fails on a second advisory in the same package: accepting one doesn't accept the package", () => {
        const { code, output } = audit(reportOf(advisory(HIGH, "high"), advisory(OTHER, "high")), [exception(HIGH)]);
        expect(code).toBe(1);
        expect(output).toContain(`BLOCKING  ${OTHER}`);
        expect(output).not.toContain(`BLOCKING  ${HIGH}`);
    });

    it("still accepts on the review-by day, and fails from the day after", () => {
        const accepted = [exception(HIGH, { reviewBy: TODAY })];
        expect(audit(reportOf(advisory(HIGH, "high")), accepted, TODAY).code).toBe(0);
        const late = audit(reportOf(advisory(HIGH, "high")), accepted, "2026-12-28");
        expect(late.code).toBe(1);
        expect(late.output).toContain(`OVERDUE   ${HIGH}: review was due ${TODAY}`);
    });

    it("only asks to remove an exception npm no longer reports, also when its date has passed", () => {
        const { code, output } = audit(report({}), [exception(HIGH, { reviewBy: "2026-01-01" })]);
        expect(code).toBe(0);
        expect(output).toContain(`unused    ${HIGH}`);
    });

    it.each([
        ["no reason", [exception(HIGH, { reason: " " })], /has no reason/],
        ["no review-by date", [exception(HIGH, { reviewBy: undefined })], /needs a reviewBy date/],
        ["a date that doesn't exist", [exception(HIGH, { reviewBy: "2027-02-30" })], /needs a reviewBy date/],
        ["an id that isn't a GHSA id", [exception("some-lib")], /not a valid id/],
        ["the same id twice", [exception(HIGH), exception(HIGH)], /listed twice/],
        ["an empty entry", [null], /not a valid id/],
        ["something that isn't a list", {}, /expected a list/],
        ["broken JSON", "[", /could not run/],
    ])("refuses an exceptions file with %s", (_case, exceptions, message) => {
        const { code, output } = audit(report({}), exceptions);
        expect(code).toBe(2);
        expect(output).toMatch(message);
    });
});

describe("audit of every package, the build and test tools included (AD-38)", () => {
    const auditAll = (npmOutput: string, exceptions: unknown[] = []) => {
        const asked: string[] = [];
        const code = run({
            audit: (command) => {
                asked.push(command);
                return npmOutput;
            },
            exceptions: () => JSON.stringify(exceptions),
            today: TODAY,
            log: () => {},
            scope: ALL,
        });
        return { code, asked };
    };

    it("asks npm about all of them, where the other one leaves the tools out", () => {
        expect(auditAll(report({})).asked).toEqual(["npm audit --json"]);
        const asked: string[] = [];
        const note = (command: string) => {
            asked.push(command);
            return report({});
        };
        run({ audit: note, exceptions: () => "[]", today: TODAY, log: () => {} });
        expect(asked).toEqual(["npm audit --omit=dev --json"]);
    });

    it.each([
        ["critical", 1],
        ["severe", 1], // a word npm adds later
        ["high", 0],
        ["moderate", 0],
    ])("on a %s advisory ends with %i", (severity, code) => {
        expect(auditAll(reportOf(advisory(HIGH, severity))).code).toBe(code);
    });

    it("passes on a critical one that was accepted with a reason", () => {
        expect(auditAll(reportOf(advisory(HIGH, "critical")), [exception(HIGH)]).code).toBe(0);
    });
});

describe("dependency audit: npm itself fails (AD-38)", () => {
    it.each([
        [
            "npm's error answer (registry down)",
            JSON.stringify({ message: "connect ETIMEDOUT", error: { summary: "" } }),
            /ETIMEDOUT/,
        ],
        ["text that isn't JSON", "<html>502</html>", /no JSON/],
        [
            "a report format it doesn't know",
            JSON.stringify({ auditReportVersion: 3, vulnerabilities: {} }),
            /no report/,
        ],
        ["a report without the list", JSON.stringify({ auditReportVersion: 2 }), /no report/],
        [
            "a report whose list has another shape",
            JSON.stringify({ auditReportVersion: 2, vulnerabilities: [] }),
            /no report/,
        ],
    ])("never passes on %s", (_case, npmOutput, message) => {
        const { code, output } = audit(npmOutput);
        expect(code).toBe(2);
        expect(output).toMatch(message);
    });

    it("never passes when npm can't be started", () => {
        const lines: string[] = [];
        const code = run({
            audit: () => {
                throw new Error("spawn npm ENOENT");
            },
            exceptions: () => "[]",
            today: TODAY,
            log: (line) => lines.push(line),
        });
        expect(code).toBe(2);
        expect(lines.join("\n")).toContain("spawn npm ENOENT");
    });
});

describe("dependency audit: this repo's setup (AD-38)", () => {
    const read = (file: string) => readFileSync(path.resolve(__dirname, "../..", file), "utf8");

    it("has a valid exceptions list", () => {
        expect(audit(reportOf(), read("scripts/audit-exceptions.json")).code).toBe(0);
    });

    it.each(["GHSA-x8j4-g9rr-8j87", "GHSA-wrjc-x8rr-h8h6", "GHSA-7m2v-44vx-v55w", "GHSA-337j-9hxr-rhxg"])(
        "no longer accepts %s: going back to React Router v6 fails the audit",
        (id) => {
            const npmOutput = reportOf(advisory(id, "high", "react-router"));
            expect(audit(npmOutput, read("scripts/audit-exceptions.json")).code).toBe(1);
        }
    );

    it("runs in CI on every push and pull request and once a week", () => {
        const workflow = read(".github/workflows/audit.yml");
        for (const trigger of ["push", "pull_request", "schedule"])
            expect(workflow).toMatch(new RegExp(`^ {2}${trigger}:`, "m"));
        expect(workflow).toMatch(/^\s+- cron: "\d+ \d+ \* \* \d"/m);
        expect(workflow).toMatch(/^\s+- run: npm run audit:prod$/m);
        expect(pkg.scripts["audit:prod"]).toBe("node scripts/audit.js");
        expect(workflow).toMatch(/^\s+- run: npm run audit:all\n\s+if: \$\{\{ !cancelled\(\) \}\}$/m);
        expect(pkg.scripts["audit:all"]).toBe("node scripts/audit.js --all");
    });
});
