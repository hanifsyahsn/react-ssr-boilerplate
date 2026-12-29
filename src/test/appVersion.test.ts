// @vitest-environment node
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import pkg from "../../package.json";
import { APP_VERSION } from "../version";

// AD-13: package.json `version` is the only version source. Both webpack bundles get it through DefinePlugin
// (a bundle without it would throw "__APP_VERSION__ is not defined" at runtime, which typecheck and the other
// tests, running under Vitest's own `define`, would not notice).
const require = createRequire(import.meta.url);

type DefinePlugin = { definitions: Record<string, unknown> };
type WebpackConfig = { plugins?: object[] };

function definedVersion(configFile: string): unknown {
    const config = require(configFile) as WebpackConfig;
    const define = (config.plugins ?? []).find((p) => p.constructor.name === "DefinePlugin") as
        | DefinePlugin
        | undefined;
    return define?.definitions.__APP_VERSION__;
}

describe("app version (AD-13)", () => {
    it("is a plain x.y.z number in package.json", () => {
        expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
    });

    it("is the package.json version in the app", () => {
        expect(APP_VERSION).toBe(pkg.version);
    });

    it.each([
        ["client", "../../webpack.client.js"],
        ["server", "../../webpack.server.js"],
    ])("is put into the %s bundle from package.json, so SSR and hydration show the same version", (_bundle, file) => {
        expect(definedVersion(file)).toBe(JSON.stringify(pkg.version));
    });
});
