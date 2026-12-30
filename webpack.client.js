// webpack.client.js
const path = require("node:path");
const MiniCssExtractPlugin = require("mini-css-extract-plugin");
const { DefinePlugin } = require("webpack");
const { version } = require("./package.json");
const { ClientAssetsManifestPlugin } = require("./webpack.assets");
const { PrecompressPlugin } = require("./webpack.precompress");
const { PublicFilesPlugin } = require("./webpack.public");
const { PrivateSourceMapsPlugin } = require("./webpack.sourceMaps");

const isDev = process.env.NODE_ENV !== "production";

module.exports = {
    mode: isDev ? "development" : "production",
    entry: {
        main: "./src/client/index.tsx",
        // AD-41: the push service worker, its own file with a fixed name at the root (its URL is its scope)
        sw: "./src/serviceWorker/sw.ts",
    },
    output: {
        path: path.resolve(__dirname, "dist/client"),
        // AD-10: hashed names under /_app/, cached for a year by the server (see webpack.assets.js)
        filename: ({ chunk }) =>
            chunk.name === "sw" ? "sw.js" : `_app/${chunk.name === "main" ? "bundle" : "[name]"}.[contenthash:8].js`,
        // A page's own file (src/routes.ts)
        chunkFilename: "_app/[name].[contenthash:8].js",
        clean: true,
        publicPath: "/",
    },
    optimization: {
        splitChunks: {
            cacheGroups: {
                // The packages apart from the app: a deploy that changes only our own code leaves this file, by far the
                // largest, in the browser's cache. Not for the service worker, which is one file.
                vendor: {
                    test: /[\\/]node_modules[\\/].*\.[cm]?js$/,
                    name: "vendor",
                    chunks: ({ name }) => name === "main",
                    enforce: true,
                },
                // One stylesheet for all pages, see webpack.assets.js
                styles: {
                    type: "css/mini-extract",
                    name: "styles",
                    chunks: ({ name }) => name !== "sw",
                    enforce: true,
                },
            },
        },
    },
    performance: { hints: false }, // webpack looks at the sizes before compression; ours: scripts/check-size.js
    module: {
        rules: [
            {
                test: /\.[jt]sx?$/,
                exclude: /node_modules/,
                use: "babel-loader",
            },
            {
                test: /\.css$/,
                use: [MiniCssExtractPlugin.loader, "css-loader", "postcss-loader"],
            },
            {
                // Fonts named in the CSS (AD-35): hashed names next to the bundle, so cached for a year like it
                test: /\.woff2$/,
                type: "asset/resource",
                generator: { filename: "_app/[name].[contenthash:8][ext]" },
            },
        ],
    },
    plugins: [
        // AD-13: the app version for the UI footer, the same value in the server bundle so SSR and hydration match.
        // Only the version string goes into the bundle, never the rest of package.json.
        new DefinePlugin({ __APP_VERSION__: JSON.stringify(version) }),
        new MiniCssExtractPlugin({
            filename: "_app/styles.[contenthash:8].css",
        }),
        new PublicFilesPlugin(path.resolve(__dirname, "public")),
        new ClientAssetsManifestPlugin(path.resolve(__dirname, "dist/client-assets.json")),
        // Production only: a development rebuild has to be quick
        ...(isDev
            ? []
            : [new PrecompressPlugin(), new PrivateSourceMapsPlugin(path.resolve(__dirname, "dist/source-maps"))]),
    ],
    resolve: {
        extensions: [".ts", ".tsx", ".js", ".jsx"],
    },
    devtool: isDev ? "cheap-module-source-map" : false, // production: webpack.sourceMaps.js
};
