import { readFileSync } from "node:fs";
import path from "node:path";
import webpack, { type Configuration } from "webpack";

/** Builds page.tsx with the app's own webpack rules (Babel, PostCSS), into one script and one stylesheet. */
export async function buildLayersPage(folder: string): Promise<{ js: string; css: string }> {
    // Babel picks the development or the production JSX by it, like `npm run test:e2e` does for the app.
    process.env.NODE_ENV = "production";
    const { module: rules, resolve } = require("../../webpack.client.js") as Configuration;
    const MiniCssExtractPlugin = require("mini-css-extract-plugin");
    const config: Configuration = {
        mode: "production",
        entry: path.join(__dirname, "page.tsx"),
        output: { path: folder, filename: "layers.js", assetModuleFilename: "[name][ext]", publicPath: "/" },
        module: rules,
        resolve,
        plugins: [
            new MiniCssExtractPlugin({ filename: "layers.css" }),
            new webpack.DefinePlugin({ __APP_VERSION__: '"e2e"' }),
        ],
    };
    await new Promise<void>((done, failed) => {
        webpack(config, (error, stats) => {
            if (error || stats?.hasErrors()) failed(error ?? new Error(stats?.toString("errors-only")));
            else done();
        });
    });
    const read = (name: string) => readFileSync(path.join(folder, name), "utf8");
    return { js: read("layers.js"), css: read("layers.css") };
}
