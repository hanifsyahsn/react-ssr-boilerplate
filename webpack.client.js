// webpack.client.js
const path = require("node:path");
const MiniCssExtractPlugin  = require("mini-css-extract-plugin");
const { ClientAssetsManifestPlugin } = require("./webpack.assets");

const isDev = process.env.NODE_ENV !== "production";

module.exports = {
    mode: isDev ? "development" : "production",
    entry: "./src/client/index.tsx",
    output: {
        path: path.resolve(__dirname, "dist/client"),
        // AD-10: hashed names under /_app/, cached for a year by the server (see webpack.assets.js)
        filename: "_app/bundle.[contenthash:8].js",
        clean: true,
        publicPath: "/",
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
                use: [
                    MiniCssExtractPlugin.loader,
                    "css-loader",
                    "postcss-loader",
                ],
            },
        ],
    },
    plugins: [
        new MiniCssExtractPlugin({
            filename: "_app/styles.[contenthash:8].css",
        }),
        new ClientAssetsManifestPlugin(path.resolve(__dirname, "dist/client-assets.json")),
    ],
    resolve: {
        extensions: [".ts", ".tsx", ".js", ".jsx"],
    },
    devtool: isDev ? "cheap-module-source-map" : false, // source maps only in dev
};