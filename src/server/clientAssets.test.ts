// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { readClientAssets } from "./clientAssets";

// AD-10: the server learns the hashed names from dist/client-assets.json at startup.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "client-assets-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

function manifest(content: string) {
    const file = path.join(dir, `m${Math.random().toString(36).slice(2)}.json`);
    fs.writeFileSync(file, content);
    return file;
}

describe("readClientAssets", () => {
    const VALID = {
        js: ["/_app/vendor.1.js", "/_app/bundle.2.js"],
        css: "/_app/styles.3.css",
        pages: { home: ["/_app/page-home.4.js"] },
    };

    it("returns the scripts, the stylesheet and each page's files the client build wrote", () => {
        expect(readClientAssets(manifest(JSON.stringify(VALID)))).toEqual(VALID);
    });

    it("refuses to start without a build, saying how to fix it", () => {
        expect(() => readClientAssets(path.join(dir, "missing.json"))).toThrow(/run npm run build first/);
    });

    it("refuses a file that isn't JSON", () => {
        expect(() => readClientAssets(manifest("not json"))).toThrow(/run npm run build first/);
    });

    it.each([
        ["no stylesheet", { css: undefined }],
        ["no script", { js: [] }],
        ["one name where the list of scripts belongs (a build from before 1.0.33)", { js: "/_app/bundle.1.js" }],
        ["a path outside /_app/ (not cached as immutable)", { js: ["/bundle.js"] }],
        ["a name that could break out of the HTML attribute", { js: ['/_app/b.js" onload="x.js'] }],
        ["a path in a folder below /_app/", { js: ["/_app/../x/b.js"] }],
        ["a stylesheet where a script belongs", { js: ["/_app/s.css"] }],
        ["a non-string name", { js: [1] }],
        ["no pages", { pages: undefined }],
        ["pages that are null", { pages: null }],
        ["pages without names", { pages: [] }],
        ["a page with a name that could break out", { pages: { home: ['/_app/p.js"x.js'] } }],
        ["a page without a file", { pages: { home: [] } }],
    ])("refuses a manifest with %s", (_name, change) => {
        expect(() => readClientAssets(manifest(JSON.stringify({ ...VALID, ...change })))).toThrow(
            /must be \{"js": \["\/_app\/\.\.\."\]/
        );
    });

    it("refuses null", () => {
        expect(() => readClientAssets(manifest("null"))).toThrow(/must be/);
    });

    it("keeps only the names, nothing else from the file", () => {
        expect(readClientAssets(manifest(JSON.stringify({ ...VALID, extra: "x" })))).toEqual(VALID);
    });
});
