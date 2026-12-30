// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import webpack from "webpack";
import { testApp } from "../test/testApp";
import { CLIENT_ERROR_PATH } from "./clientErrors";
import { stackReader } from "./readableStack";

// AD-43: an error in the minified script is logged with the place in our own file. Against a real webpack build.
const { PrivateSourceMapsPlugin } = createRequire(import.meta.url)("../../webpack.sourceMaps.js") as {
    PrivateSourceMapsPlugin: new (folder: string) => webpack.WebpackPluginInstance;
};

const SOURCE = `// A comment, so the code starts on line 2
export function submitForm(form) {
    if (!form.ready) throw new Error("not ready");
    return form;
}
window.submitForm = submitForm;
`;

const folder = mkdtempSync(path.join(tmpdir(), "source-maps-"));
const maps = path.join(folder, "source-maps");
const publicFolder = path.join(folder, "client");
let script: string;
let code: string;

beforeAll(async () => {
    writeFileSync(path.join(folder, "form.js"), SOURCE);
    mkdirSync(maps);
    writeFileSync(path.join(maps, "bundle.fromanearlierbuild.js.map"), "{}");
    await new Promise<void>((done, failed) => {
        webpack(
            {
                mode: "production",
                context: folder,
                entry: "./form.js",
                output: { path: publicFolder, filename: "_app/bundle.[contenthash:8].js" },
                plugins: [new PrivateSourceMapsPlugin(maps)],
            },
            (error, stats) =>
                error || stats?.hasErrors() ? failed(error ?? new Error(stats?.toString("errors-only"))) : done()
        );
    });
    script = readdirSync(path.join(publicFolder, "_app"))[0] as string;
    code = readFileSync(path.join(publicFolder, "_app", script), "utf8");
}, 30_000);
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** Where `text` starts in the minified script, as a browser counts; `shift` characters further on. */
const at = (text: string, shift = 0) => {
    const start = code.indexOf(text) + shift;
    expect(start).toBeGreaterThan(0);
    const lines = code.slice(0, start).split("\n");
    return `${lines.length}:${(lines.pop() as string).length + 1}`;
};

describe("the source maps of a production build", () => {
    it("are never among the public files, and the script doesn't name one", () => {
        expect(readdirSync(publicFolder, { recursive: true }).filter((file) => String(file).endsWith(".map"))).toEqual(
            []
        );
        expect(code).not.toContain("sourceMappingURL");
    });

    it("lie apart, only this build's, and without the text of our files", () => {
        expect(readdirSync(maps)).toEqual([`${script}.map`]);
        const map = readFileSync(path.join(maps, `${script}.map`), "utf8");
        expect(JSON.parse(map).sources).toContain("./form.js");
        expect(map).not.toContain("A comment");
    });
});

describe("a stack from a browser", () => {
    it.each([
        ["Chrome", (place: string) => `Error: not ready\n    at a (${place})\n    at async b (${place})`],
        ["Firefox and Safari", (place: string) => `a@${place}\n@${place}`],
    ])("names our own file, line and column: %s", (_browser, stackWith) => {
        const place = `https://app.example.com/_app/${script}:${at("Error(")}`;
        expect(stackReader(maps)(stackWith(place))).toBe(stackWith("form.js:3:32"));
    });

    it("is exact to the character: the one before belongs to the word before", () => {
        const read = stackReader(maps);
        expect(read(`/_app/${script}:${at("Error(")}`)).toBe("form.js:3:32");
        expect(read(`/_app/${script}:${at("Error(", -1)}`)).toBe("form.js:3:22"); // throw
    });

    it("keeps a place in a script this build doesn't have, or outside our scripts", () => {
        const stack = [
            "    at a (https://app.example.com/_app/bundle.0ldbu1ld.js:1:20)",
            `    at b (https://app.example.com/other/${script}:1:20)`,
            "    at c (https://app.example.com/_app/../source-maps/x.js:1:20)",
            "    at d (native)",
        ].join("\n");
        expect(stackReader(maps)(stack)).toBe(stack);
    });

    it("keeps everything when there are no maps or a map is broken", () => {
        const stack = `at a (https://app.example.com/_app/${script}:1:20)`;
        expect(stackReader(path.join(folder, "nowhere"))(stack)).toBe(stack);
        const broken = path.join(folder, "broken");
        mkdirSync(broken);
        writeFileSync(path.join(broken, `${script}.map`), "{");
        expect(stackReader(broken)(stack)).toBe(stack);
    });

    it("can't keep the server busy, however it is written", () => {
        const read = stackReader(maps);
        const started = Date.now();
        for (const text of ["https://", "/_app/", `/_app/${script}:1:1 `, "/_app/a.js:", "9", "https://a/_app/"])
            read(text.repeat(4000 / text.length));
        expect(Date.now() - started).toBeLessThan(500);
    });
});

describe("the log line of a reported error", () => {
    let error: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        error = vi.spyOn(console, "error").mockImplementation(() => {});
    });
    const report = (stack: string) =>
        request(testApp({ sourceMapsDir: maps }))
            .post(CLIENT_ERROR_PATH)
            .send({ message: "not ready", stack });

    it("has the readable places, and still no query", async () => {
        await report(
            `at a (https://app.example.com/_app/${script}:${at("Error(")})\nat https://app.example.com/x?code=042917`
        );
        const line = String(error.mock.calls[0]?.[0]);
        expect(line).toContain("at a (form.js:3:32)");
        expect(line).not.toContain("042917");
    });
});
