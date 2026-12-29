// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { chunkOf } from "../pages/lazyPage";
import { routes } from "../routes";
import type { ClientAssets } from "../server/clientAssets";

// AD-10: the client build's manifest of hashed names (webpack.assets.js, CommonJS like the webpack configs).
const require = createRequire(import.meta.url);
const { clientAssetsManifest } = require("../../webpack.assets.js") as {
    clientAssetsManifest: (groups: Record<string, string[]>) => ClientAssets;
};

const MAIN = ["_app/vendor.1.js", "_app/styles.2.css", "_app/bundle.3.js"];

describe("client-assets.json from the emitted files", () => {
    it("names the scripts every page needs in loading order, the stylesheet and each page's own scripts", () => {
        const groups = {
            main: MAIN,
            sw: ["sw.js"],
            "page-home": ["_app/page-home.4.js"],
            "page-login": ["_app/927.5.js", "_app/page-login.6.js"],
        };
        expect(clientAssetsManifest(groups)).toEqual({
            js: ["/_app/vendor.1.js", "/_app/bundle.3.js"],
            css: "/_app/styles.2.css",
            pages: { home: ["/_app/page-home.4.js"], login: ["/_app/927.5.js", "/_app/page-login.6.js"] },
        });
    });

    it("leaves out what is no script to load: source maps, compressed copies, licenses, fonts, files outside _app/", () => {
        const extra = [
            "_app/bundle.3.js.map",
            "_app/bundle.3.js.br",
            "_app/bundle.3.js.LICENSE.txt",
            "_app/mono.7.woff2",
            "other.js",
        ];
        expect(clientAssetsManifest({ main: [...MAIN, ...extra] }).js).toEqual([
            "/_app/vendor.1.js",
            "/_app/bundle.3.js",
        ]);
    });

    it("names a page's stylesheet and the app's own scripts only once", () => {
        const manifest = clientAssetsManifest({ main: MAIN, "page-home": [...MAIN, "_app/page-home.4.js"] });
        expect(manifest.pages.home).toEqual(["/_app/page-home.4.js"]);
    });

    it("fails the build when the app has no script, instead of writing a manifest the server can't use", () => {
        expect(() => clientAssetsManifest({ main: ["_app/styles.2.css"] })).toThrow(/the app has no _app\/\*\.js/);
        expect(() => clientAssetsManifest({ main: ["bundle.js", "_app/styles.2.css"] })).toThrow(/the app has no/);
    });

    it("fails the build when a page has no file of its own, because other code imports it directly", () => {
        expect(() => clientAssetsManifest({ main: MAIN, "page-home": ["_app/bundle.3.js"] })).toThrow(
            /page-home has no file of its own/
        );
    });

    it("fails the build when a page brings a stylesheet of its own: its HTML would show unstyled first", () => {
        expect(() => clientAssetsManifest({ main: MAIN, "page-home": ["_app/page-home.8.css"] })).toThrow(
            /expected one _app\/\*\.css, found/
        );
        expect(() => clientAssetsManifest({ main: ["_app/bundle.3.js"] })).toThrow(
            /expected one _app\/\*\.css, found none/
        );
    });
});

describe("pages as files of their own", () => {
    it("has one chunk per route, whose name in the import is the one the server looks up", () => {
        const source = readFileSync(path.resolve(__dirname, "../routes.ts"), "utf8");
        const inImports = [
            ...source.matchAll(/lazyPage\(\s*"([^"]+)",\s*\(\) => import\(\/\* webpackChunkName: "page-([^"]+)" \*\//g),
        ];
        for (const [, name, chunkName] of inImports) expect(chunkName).toBe(name);
        expect(routes.map(chunkOf).sort()).toEqual(inImports.map(([, name]) => name).sort());
        expect(new Set(routes.map(chunkOf)).size).toBe(routes.length);
    });
});
