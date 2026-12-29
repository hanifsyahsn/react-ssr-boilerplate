import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
const FIX = "Run `npm run test:e2e`, which builds first.";

/** The tests are only worth something on what users get: this version's production build, not a leftover or a dev one. */
export default function checkBuild(): void {
    const bundles = path.join(ROOT, "dist/client/_app");
    if (!existsSync(bundles) || !existsSync(path.join(ROOT, "dist/server/server.js"))) {
        throw new Error(`There is no build in dist/. ${FIX}`);
    }
    const files = readdirSync(bundles);
    // webpack.client.js writes source maps in development only.
    if (files.some((file) => file.endsWith(".map"))) throw new Error(`dist/ holds a development build. ${FIX}`);
    const server = readFileSync(path.join(ROOT, "dist/server/server.js"), "utf8");
    if (server.includes("sourceMappingURL=data:")) throw new Error(`dist/ holds a development server. ${FIX}`);
    const { version } = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as { version: string };
    const scripts = files
        .filter((file) => file.endsWith(".js"))
        .map((file) => readFileSync(path.join(bundles, file), "utf8"));
    if (!server.includes(version) || !scripts.some((script) => script.includes(version)))
        throw new Error(`dist/ is not version ${version}. ${FIX}`);
}
