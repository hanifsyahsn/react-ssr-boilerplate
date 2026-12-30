// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// AD-10: the check of how much a visitor downloads (scripts/check-size.js), on builds made up here.
const require = createRequire(import.meta.url);
const { main } = require("../../scripts/check-size.js") as {
    main: (dist: string, budgetFile: string, log: (line: string) => void) => number;
};

let folder: string;
let lines: string[];

/** A build whose files have these sizes in bytes; a name with `.br` is the compressed copy that is sent instead. */
function check(files: Record<string, number>, budget: object = { everyPage: 100, onePage: 10 }) {
    mkdirSync(path.join(folder, "client/_app"), { recursive: true });
    for (const [name, size] of Object.entries(files))
        writeFileSync(path.join(folder, "client/_app", name), "x".repeat(size));
    writeFileSync(
        path.join(folder, "client-assets.json"),
        JSON.stringify({
            js: ["/_app/vendor.js", "/_app/bundle.js"],
            css: "/_app/styles.css",
            pages: { home: ["/_app/home.js"], report: ["/_app/shared.js", "/_app/report.js"] },
        })
    );
    writeFileSync(path.join(folder, "budget.json"), JSON.stringify(budget));
    return main(folder, path.join(folder, "budget.json"), (line) => lines.push(line));
}
const BUILD = {
    "vendor.js": 300_000,
    "vendor.js.br": 80_000,
    "bundle.js": 10_000,
    "styles.css": 10_000,
    "home.js": 200,
    "shared.js": 4_000,
    "report.js": 6_000,
};

beforeEach(() => {
    folder = mkdtempSync(path.join(tmpdir(), "size-"));
    lines = [];
});
afterEach(() => rmSync(folder, { recursive: true }));

describe("the size budget", () => {
    it("passes a build that just fits, counting the compressed copy where there is one, and says how large it is", () => {
        expect(check(BUILD)).toBe(0);
        expect(lines).toEqual(['Every page loads 100.0 kB; the largest page\'s own code is 10.0 kB ("report").']);
    });

    it.each(["vendor.js.br", "bundle.js", "styles.css"])("fails when %s makes every page heavier", (name) => {
        expect(check({ ...BUILD, [name]: BUILD[name as keyof typeof BUILD] + 100 })).toBe(1);
        expect(lines).toContain("Over the budget: what every page loads: 100.1 kB, the budget is 100 kB");
    });

    it("fails when one page's own code is too large, a file it shares with others included, and names the page", () => {
        expect(check({ ...BUILD, "shared.js": 4_100 })).toBe(1);
        expect(lines).toContain('Over the budget: the page "report": 10.1 kB, the budget is 10 kB');
        expect(lines.join()).not.toContain('"home"');
    });

    it("never passes for want of a budget", () => {
        expect(() => check(BUILD, { everyPage: 100 })).toThrow('needs "onePage"');
        expect(() => check(BUILD, { everyPage: "lots", onePage: 10 })).toThrow('needs "everyPage"');
    });

    it("never passes for want of a file of the build", () => {
        const { "report.js": _, ...rest } = BUILD;
        expect(() => check(rest)).toThrow("report.js");
    });
});
