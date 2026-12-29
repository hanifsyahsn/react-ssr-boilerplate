// @vitest-environment node
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import tailwindcss from "@tailwindcss/postcss";
import postcss, { type AtRule } from "postcss";
import { describe, expect, it } from "vitest";
import { errorPageHtml } from "../server/errorPage";

// fonts.md (AD-35): UI text in a system stack; codes in JetBrains Mono, from our own files.
const SANS = '"Segoe UI", Arial, Helvetica, sans-serif';
const STYLES = path.resolve(__dirname, "../styles");
const FONTS = path.resolve(__dirname, "../assets/fonts/jetbrains-mono");
const css = readFileSync(path.join(STYLES, "global.css"), "utf8");

const fontFaces: Record<string, string>[] = [];
postcss.parse(css).walkAtRules("font-face", (rule: AtRule) => {
    const face: Record<string, string> = {};
    rule.walkDecls((decl) => {
        face[decl.prop] = decl.value;
    });
    fontFaces.push(face);
});
const fileOf = (face: Record<string, string>) =>
    face.src?.match(/^url\("([^"]+\.woff2)"\) format\("woff2"\)$/)?.[1] ?? "";

describe("fonts (fonts.md)", () => {
    it("sets the UI font to the system stack and uses it for the page", () => {
        expect(css).toMatch(/@theme\s*{[^}]*--font-sans:\s*"Segoe UI", Arial, Helvetica, sans-serif;/);
        expect(css).toMatch(/html,\s*body {[^}]*font-family: var\(--font-sans\);/);
    });

    it("shows codes in JetBrains Mono, with the system's monospace fonts until it has loaded", () => {
        expect(css).toMatch(
            /@theme\s*{[^}]*--font-mono:\s*"JetBrains Mono", ui-monospace, [^;]*Consolas, [^;]*monospace;/
        );
        for (const face of fontFaces) {
            expect(face["font-family"]).toBe('"JetBrains Mono"');
            expect(face["font-display"]).toBe("swap");
        }
    });

    it("shows every character of a code as typed: no ligature that turns -> or -- into one sign", async () => {
        const input = css.replace(
            '@import "tailwindcss";',
            '@import "tailwindcss" source(none);\n@source inline("font-mono");'
        );
        const built = await postcss([tailwindcss()]).process(input, { from: path.join(STYLES, "global.css") });
        const utility: Record<string, string> = {};
        postcss.parse(built.css).walkRules(".font-mono", (rule) => {
            rule.walkDecls((decl) => {
                utility[decl.prop] = decl.value;
            });
        });
        expect(utility["font-family"]).toBe("var(--font-mono)");
        expect(utility["font-feature-settings"]).toBe("var(--font-mono--font-feature-settings)");
        expect(built.css).toMatch(/--font-mono--font-feature-settings:\s*"calt" 0;/);
    });

    it("loads every font from our own files, never from another site", () => {
        expect(fontFaces).toHaveLength(2);
        for (const face of fontFaces) {
            expect(fileOf(face), face.src).not.toBe("");
            expect(existsSync(path.resolve(STYLES, fileOf(face))), face.src).toBe(true);
        }
        expect(css.match(/url\([^)]*\)/g)).toHaveLength(2);
        for (const line of css.match(/@import[^;]+;/g) ?? [])
            expect(line).toMatch(/^@import "(tailwindcss|\.\/[\w-]+\.css)";$/);
    });

    it("needs the second file only for letters beyond plain Latin: a code never downloads it", () => {
        const plain = fontFaces.filter((face) => face["unicode-range"]?.startsWith("U+0000-00FF"));
        expect(plain.map(fileOf)).toEqual([expect.stringMatching(/jetbrains-mono-latin-wght-normal\.woff2$/)]);
        const other = fontFaces.find((face) => !plain.includes(face));
        const starts = [...(other?.["unicode-range"] ?? "").matchAll(/U\+([0-9A-F]+)/gi)].map((m) =>
            Number.parseInt(m[1]!, 16)
        );
        expect(starts.length).toBeGreaterThan(0);
        expect(Math.min(...starts)).toBeGreaterThan(0xff);
    });

    it("ships the font files exactly as recorded in SOURCE.md, the licence included", () => {
        const recorded = Object.fromEntries(
            [
                ...readFileSync(path.join(FONTS, "SOURCE.md"), "utf8").matchAll(/^\| (\S+) \| ([0-9a-f]{64}) \|\r?$/gm),
            ].map((m) => [m[1], m[2]])
        );
        const files = readdirSync(FONTS).filter((file) => file !== "SOURCE.md");
        expect(files.sort()).toEqual(Object.keys(recorded).sort());
        expect(files).toContain("LICENSE");
        for (const file of files) {
            const sha = createHash("sha256")
                .update(readFileSync(path.join(FONTS, file)))
                .digest("hex");
            expect(sha, file).toBe(recorded[file]);
        }
    });

    it("builds the fonts to hashed names under /_app/, which the server lets browsers keep for a year", () => {
        type Rule = { test: RegExp; type?: string; generator?: { filename: string } };
        const { module } = createRequire(import.meta.url)("../../webpack.client.js") as { module: { rules: Rule[] } };
        const rule = module.rules.find((r) => r.test.test("jetbrains-mono.woff2"));
        expect(rule).toMatchObject({
            type: "asset/resource",
            generator: { filename: "_app/[name].[contenthash:8][ext]" },
        });
    });

    it("shows the 500 page in the same system stack", () => {
        expect(errorPageHtml("n")).toContain(`font-family: ${SANS};`);
    });
});
