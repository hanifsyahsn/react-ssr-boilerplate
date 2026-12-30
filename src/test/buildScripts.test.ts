// @vitest-environment node
import { execSync } from "node:child_process";
import path from "node:path";
import { expect, it } from "vitest";
import { scripts } from "../../package.json";

const root = path.resolve(__dirname, "../..");
const bin = path.join(root, "node_modules/.bin");

it.each(["build:client", "build:server"] as const)(
    "npm run %s makes the production bundle, also where NODE_ENV says development",
    (name) => {
        // The script itself, up to webpack: instead of building it says which build webpack would make.
        const command = scripts[name].replace(/\bwebpack --config /, "node src/test/fixtures/buildMode.js ");
        expect(command).not.toBe(scripts[name]);
        const env = { ...process.env, NODE_ENV: "development", PATH: bin + path.delimiter + process.env.PATH };
        expect(execSync(command, { cwd: root, env, encoding: "utf8" }).trim()).toBe("production");
    }
);

it("npm run build makes both bundles that way", () => {
    expect(scripts.build).toBe("npm run build:client && npm run build:server");
});
