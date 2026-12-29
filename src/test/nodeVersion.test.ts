// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import pkg from "../../package.json";

// AD-36: production, CI and the types follow one Node major. Moving only one of them would test on a different
// Node than the one that serves the pages, and nothing else notices.
const read = (file: string) => readFileSync(path.resolve(__dirname, "../..", file), "utf8");
const dockerfile = read("Dockerfile");
const productionMajor = Number(
    /^ARG NODE_IMAGE=node:(\d+)\.\d+\.\d+-alpine[\d.]+@sha256:[0-9a-f]{64}\s*$/m.exec(dockerfile)?.[1]
);

describe("Node version (AD-36)", () => {
    // A tag alone can point to another image tomorrow: then a server builds on something CI has never run.
    it("is one exact image, Node 24 or newer (20 has no security fixes since 2026-04-30)", () => {
        expect(productionMajor).toBeGreaterThanOrEqual(24);
    });

    it("builds and runs the image on the same Node", () => {
        const stages = dockerfile.match(/^FROM .+$/gm) ?? [];
        expect(stages).toHaveLength(2);
        for (const stage of stages) expect(stage).toMatch(/^FROM \$\{NODE_IMAGE\}( AS builder)?$/);
    });

    it("is the same major in every CI workflow, and every setup-node step names it", () => {
        const workflows = readdirSync(path.resolve(__dirname, "../../.github/workflows")).filter((f) =>
            /\.ya?ml$/.test(f)
        );
        const jobs = workflows.map((file) => {
            const yaml = read(`.github/workflows/${file}`);
            const setups = yaml.match(/uses: actions\/setup-node@/g) ?? [];
            const versions = [...yaml.matchAll(/^\s*node-version: (\S+)/gm)].map((match) => match[1]);
            return { file, setups: setups.length, versions };
        });
        expect(jobs.map((job) => job.file)).toContain("ci.yml");
        expect(jobs.find((job) => job.file === "ci.yml")?.setups).toBeGreaterThan(0);
        for (const { file, setups, versions } of jobs) {
            expect({ file, versions }).toEqual({ file, versions: Array(setups).fill(String(productionMajor)) });
        }
    });

    it("is the oldest Node package.json accepts", () => {
        expect(pkg.engines.node).toBe(`>=${productionMajor}`);
    });

    it("is the major the Node types describe, so typecheck refuses an API production lacks", () => {
        expect(pkg.devDependencies["@types/node"]).toMatch(new RegExp(`^\\^${productionMajor}\\.`));
    });
});
