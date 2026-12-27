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
    it("returns the hashed bundle and stylesheet the client build wrote", () => {
        const file = manifest('{"js":"/_app/bundle.43be75b9.js","css":"/_app/styles.2b779ec5.css"}\n');
        expect(readClientAssets(file)).toEqual({ js: "/_app/bundle.43be75b9.js", css: "/_app/styles.2b779ec5.css" });
    });

    it("refuses to start without a build, saying how to fix it", () => {
        expect(() => readClientAssets(path.join(dir, "missing.json"))).toThrow(/run npm run build first/);
    });

    it("refuses a file that isn't JSON", () => {
        expect(() => readClientAssets(manifest("not json"))).toThrow(/run npm run build first/);
    });

    it.each([
        ["no stylesheet", '{"js":"/_app/bundle.1.js"}'],
        ["a path outside /_app/ (not cached as immutable)", '{"js":"/bundle.js","css":"/_app/styles.1.css"}'],
        ["a name that could break out of the HTML attribute", '{"js":"/_app/b.js\\" onload=\\"x.js","css":"/_app/s.css"}'],
        ["a path in a folder below /_app/", '{"js":"/_app/../x/b.js","css":"/_app/s.css"}'],
        ["a stylesheet where the bundle belongs", '{"js":"/_app/s.css","css":"/_app/s.css"}'],
        ["a non-string name", '{"js":1,"css":"/_app/styles.1.css"}'],
        ["null", "null"],
    ])("refuses a manifest with %s", (_name, content) => {
        expect(() => readClientAssets(manifest(content))).toThrow(/must be \{"js": "\/_app\/\.\.\."/);
    });

    it("keeps only the two names, nothing else from the file", () => {
        const file = manifest('{"js":"/_app/b.js","css":"/_app/s.css","extra":"x"}');
        expect(readClientAssets(file)).toEqual({ js: "/_app/b.js", css: "/_app/s.css" });
    });
});
