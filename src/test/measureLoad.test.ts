// @vitest-environment node
import { createRequire } from "node:module";
import { transformAsync } from "@babel/core";
import { describe, expect, it } from "vitest";

// The measurement itself is run by hand (scripts/measure-load.js); here only what could make its numbers wrong.
const require = createRequire(import.meta.url);
const { summarize, unfit } = require("../../scripts/measure-load.js") as {
    summarize: (times: number[], seconds: number) => { perSecond: number; p50: number; p95: number; p99: number };
    unfit: (serverBundle: string) => string | undefined;
};

describe("measuring how many visitors a server can take", () => {
    it("says how many were answered per second, and what the slowest of them waited", () => {
        const times = Array.from({ length: 200 }, (_, i) => 200 - i); // 200 ms down to 1 ms
        expect(summarize(times, 4)).toEqual({ perSecond: 50, p50: 101, p95: 191, p99: 199 });
    });

    it("counts nothing when nothing was answered", () => {
        expect(summarize([], 5)).toEqual({ perSecond: 0, p50: 0, p95: 0, p99: 0 });
    });

    it("refuses a development build, which is many times slower", async () => {
        const built = async (env: string) => {
            const result = await transformAsync("export const page = <main>Hello</main>;", {
                filename: "page.tsx",
                envName: env,
                cwd: process.cwd(),
            });
            return result?.code ?? "";
        };
        expect(unfit(await built("development"))).toMatch(/npm run build/);
        expect(unfit(await built("production"))).toBeUndefined();
    });
});
