// Hot module replacement: a saved component or stylesheet is swapped in the open tab, and what was typed there stays.
// Only `npm run dev` reads this file (scripts/dev.js), so none of it can end up in a production build.
const MiniCssExtractPlugin = require("mini-css-extract-plugin");
const ReactRefreshPlugin = require("@pmmmwh/react-refresh-webpack-plugin");
const { DefinePlugin, HotModuleReplacementPlugin, NormalModule } = require("webpack");

const SERVICE_WORKER = "sw";

/**
 * Tells the loaders that nothing is hot. The one of the stylesheets would swap them in a way of its own, and it writes the
 * time into every build: each save would look like a change for the browser (src/client/hotUpdate.ts swaps the stylesheet).
 */
class NoHotLoadersPlugin {
    apply(compiler) {
        compiler.hooks.compilation.tap("NoHotLoadersPlugin", (compilation) => {
            NormalModule.getCompilationHooks(compilation).loader.tap("NoHotLoadersPlugin", (context) => {
                context.hot = false;
            });
        });
    }
}

/** The client build of webpack.client.js as two: the app with hot replacement, and the service worker without. */
function hotConfigs(client) {
    const { [SERVICE_WORKER]: worker, ...app } = client.entry;
    const [main, ...others] = Object.keys(app);
    if (!worker || !main || others.length > 0)
        throw new Error("webpack.hot.js: expected the app and the service worker");
    return [
        {
            ...client,
            name: "browser",
            entry: { [main]: ["./src/client/hot.ts", app[main]] },
            // The service worker is another build's file in the same folder.
            output: {
                ...client.output,
                clean: { keep: `${SERVICE_WORKER}.js` },
                // Named after the build before, so `npm run dev` started again on the same code uses a name a second time:
                // not in _app/, whose files the browser keeps for a year without asking.
                hotUpdateMainFilename: "hot/[runtime].[fullhash].hot-update.json",
                hotUpdateChunkFilename: "hot/[id].[fullhash].hot-update.js",
            },
            module: {
                ...client.module,
                rules: client.module.rules.map((rule) =>
                    rule.use === "babel-loader"
                        ? { ...rule, use: { loader: "babel-loader", options: { plugins: ["react-refresh/babel"] } } }
                        : rule
                ),
            },
            plugins: [
                // src/client/hotUpdate.ts changes the one stylesheet itself, so webpack's own way must not try as well.
                ...client.plugins.map((plugin) =>
                    plugin instanceof MiniCssExtractPlugin
                        ? new MiniCssExtractPlugin({ filename: plugin.options.filename, runtime: false })
                        : plugin
                ),
                new HotModuleReplacementPlugin(),
                new NoHotLoadersPlugin(), // after the line above, which says the opposite
                // Errors stay where they were: in the terminal and in the page's own error screen.
                new ReactRefreshPlugin({ overlay: false }),
            ],
        },
        {
            ...client,
            name: "service worker",
            entry: { [SERVICE_WORKER]: worker },
            output: { ...client.output, clean: false },
            plugins: client.plugins.filter((plugin) => plugin instanceof DefinePlugin),
        },
    ];
}

module.exports = { hotConfigs };
