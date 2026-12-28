// @vitest-environment node
import path from "node:path";
import { transformAsync } from "@babel/core";
import { describe, expect, it } from "vitest";

// babel.config.js names the oldest browsers. Without it Babel 8 follows "whatever is common today", so a package update
// could quietly lock an older phone out.
const compile = async (code: string) =>
    (await transformAsync(code, { cwd: path.resolve(__dirname, "../.."), filename: "example.tsx" }))?.code ?? "";

describe("the script for older browsers (iOS 14.5, Chrome 85)", () => {
    it.each([
        ["a static block (iOS 16.4)", "export class A { static x: number; static { A.x = 1; } }", /static\s*\{/],
        ["a private name check (iOS 15)", "export class A { #x = 1; has(o: object) { return #x in o; } }", /#x\s+in/],
        ["a private method (iOS 15)", "export class A { #x() { return 1; } y() { return this.#x(); } }", /#x\s*\(/],
        ["the v flag of a pattern (iOS 17)", "export const a = /[\\p{L}--[a-z]]/v;", /\/v/],
    ])("%s is rewritten", async (_what, source, newer) => {
        expect(source).toMatch(newer);
        expect(await compile(source)).not.toMatch(newer);
    });

    it("what those browsers know stays as it is, so nothing is sent twice as long as needed", async () => {
        const source = "export const a = async (b?: { c: number }) => b?.c ?? 1;";
        expect(await compile(source)).toMatch(/async b\s*=>\s*b\?\.c \?\? 1/);
    });
});
