// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { errorPageHtml } from "../server/errorPage";

// fonts.md (as server app M): system font stacks, nothing downloaded; codes use Tailwind's default --font-mono.
const SANS = '"Segoe UI", Arial, Helvetica, sans-serif';
const css = readFileSync(path.resolve(__dirname, "../styles/global.css"), "utf8");

describe("fonts (fonts.md)", () => {
    it("sets the UI font to the system stack and uses it for the page", () => {
        expect(css).toMatch(/@theme\s*{[^}]*--font-sans:\s*"Segoe UI", Arial, Helvetica, sans-serif;/);
        expect(css).toMatch(/html, body {[^}]*font-family: var\(--font-sans\);/);
    });

    it("keeps Tailwind's default monospace stack (no --font-mono override)", () => {
        expect(css).not.toMatch(/--font-mono\s*:/);
    });

    it("downloads no font: no @font-face, no font URL, no other @import", () => {
        expect(css).not.toMatch(/@font-face|fonts\.googleapis|fonts\.gstatic|url\(/);
        expect(css.match(/@import [^;]+;/g)).toEqual(['@import "tailwindcss";']);
    });

    it("shows the 500 page in the same system stack", () => {
        expect(errorPageHtml("n")).toContain(`font-family: ${SANS};`);
    });
});
