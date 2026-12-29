// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import pkg from "../../package.json";

// The production image installs `dependencies` only (Dockerfile, `npm ci --omit=dev`), and the server's bundle loads its
// packages from there. So that list is exactly what the app's own code imports.
const SRC = path.resolve(__dirname, "..");

function appFiles(dir = SRC): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return full === __dirname ? [] : appFiles(full);
        return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
    });
}

function importedPackages(): string[] {
    const names = appFiles().flatMap((file) => {
        const code = readFileSync(file, "utf8");
        const top = code.matchAll(/^\s*(?:import|export)\s(?!type\s)(?:[^"';]*?\sfrom\s)?["']([^"'.][^"']*)["']/gm);
        const later = code.matchAll(/\bimport\(\s*(?:\/\*.*?\*\/\s*)?["']([^"'.][^"']*)["']/g);
        return [...top, ...later].map((match) => match[1]);
    });
    const packages = names
        .filter((name) => !name.startsWith("node:"))
        .map((name) =>
            name
                .split("/")
                .slice(0, name.startsWith("@") ? 2 : 1)
                .join("/")
        );
    return [...new Set(packages)].sort();
}

describe("packages in the production image", () => {
    it("every package the app imports is there, and none that only the build needs", () => {
        expect(Object.keys(pkg.dependencies).sort()).toEqual(importedPackages());
    });
});
