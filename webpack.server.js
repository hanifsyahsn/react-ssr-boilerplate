// webpack.server.js
const path = require("node:path");
const nodeExternals = require("webpack-node-externals");
const { DefinePlugin } = require("webpack");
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
            }
        ],
    },
    plugins: [
        // AD-13: the same app version as the client bundle (webpack.client.js), so SSR and hydration match.
        new DefinePlugin({ __APP_VERSION__: JSON.stringify(version) }),
    ],
    resolve: {
        extensions: [".ts", ".tsx", ".js", ".jsx"],
    },
    devtool: isDev ? "inline-source-map" : false,
};
