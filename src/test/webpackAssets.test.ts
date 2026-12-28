// @vitest-environment node
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

// AD-10: the client build's manifest of hashed names (webpack.assets.js, CommonJS like the webpack configs).
const require = createRequire(import.meta.url);
const { clientAssetsManifest } = require("../../webpack.assets.js") as {
    clientAssetsManifest: (files: string[]) => { js: string; css: string };
};

describe("client-assets.json from the emitted files", () => {
    it("names the hashed bundle and stylesheet under /_app/, ignoring compressed copies, source maps, license files and fonts", () => {
        const files = [
            "_app/bundle.43be75b9.js",
            "_app/bundle.43be75b9.js.br",
            "_app/bundle.43be75b9.js.gz",
            "_app/bundle.43be75b9.js.map",
            "_app/bundle.43be75b9.js.LICENSE.txt",
            "_app/styles.2b779ec5.css",
            "_app/styles.2b779ec5.css.br",
            "_app/styles.2b779ec5.css.map",
            "_app/jetbrains-mono-latin-wght-normal.6724bbc0.woff2",
        ];
        expect(clientAssetsManifest(files)).toEqual({ js: "/_app/bundle.43be75b9.js", css: "/_app/styles.2b779ec5.css" });
    });

    it("fails the build when there is no bundle, instead of writing a manifest the server can't use", () => {
        expect(() => clientAssetsManifest(["_app/styles.1.css"])).toThrow(/expected one _app\/\*\.js, found none/);
    });

    it("fails the build when there are two bundles (code splitting needs a manifest change first)", () => {
        expect(() => clientAssetsManifest(["_app/a.1.js", "_app/b.2.js", "_app/s.css"])).toThrow(
            /expected one _app\/\*\.js, found _app\/a\.1\.js, _app\/b\.2\.js/
        );
    });

    it("ignores files outside _app/ (not hashed, not cached as immutable)", () => {
        expect(() => clientAssetsManifest(["bundle.js", "_app/s.1.css"])).toThrow(/found none/);
    });
});
