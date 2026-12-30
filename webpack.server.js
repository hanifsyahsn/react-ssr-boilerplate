// webpack.server.js
const path = require("node:path");
const nodeExternals = require("webpack-node-externals");
const { DefinePlugin, optimize } = require("webpack");
const { version } = require("./package.json");

const isDev = process.env.NODE_ENV !== "production";

module.exports = {
    mode: isDev ? "development" : "production",
    target: "node",
    externals: [nodeExternals()],
    entry: "./src/server/server.tsx",
    output: {
        path: path.resolve(__dirname, "dist/server"),
        filename: "server.js",
    },
    module: {
        rules: [
            {
                test: /\.[jt]sx?$/,
                exclude: /node_modules/,
                use: "babel-loader",
            },
            {
                test: /\.css$/,
                loader: "ignore-loader",
            },
        ],
    },
    plugins: [
        // One file: the server has every page at hand, only the browser loads them one by one (src/routes.ts).
        new optimize.LimitChunkCountPlugin({ maxChunks: 1 }),
        // AD-13: the same app version as the client bundle (webpack.client.js), so SSR and hydration match.
        new DefinePlugin({ __APP_VERSION__: JSON.stringify(version) }),
    ],
    resolve: {
        extensions: [".ts", ".tsx", ".js", ".jsx"],
    },
    // Production: read by Node itself (`--enable-source-maps`), so a stack in the log names our own files. Not public.
    devtool: isDev ? "inline-source-map" : "nosources-source-map",
};
