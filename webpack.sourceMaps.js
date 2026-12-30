// AD-43: what the browser runs is minified, so an error there says `bundle.<hash>.js:1:48210`. The maps back to our own
// files stay with the server, which reads them for its log (src/server/readableStack.ts). They are written next to
// `dist/client`, never into it: what lies there is public. Without the source text, only files, lines and names.
const fs = require("node:fs");
const path = require("node:path");
const { SourceMapDevToolPlugin } = require("webpack");

const MAP = /\.map$/;

class PrivateSourceMapsPlugin {
    constructor(folder) {
        this.folder = folder;
    }

    apply(compiler) {
        new SourceMapDevToolPlugin({
            test: /^_app\/.+\.js$/,
            filename: "[file].map",
            append: false, // no line in the script that names a map
            noSources: true,
            moduleFilenameTemplate: "[resource-path]",
        }).apply(compiler);
        const { Compilation } = compiler.webpack;
        let maps = [];
        compiler.hooks.thisCompilation.tap("PrivateSourceMapsPlugin", (compilation) => {
            maps = [];
            // Last: the names have their final hash, and nothing after this looks at the files.
            const stage = Compilation.PROCESS_ASSETS_STAGE_REPORT;
            compilation.hooks.processAssets.tap({ name: "PrivateSourceMapsPlugin", stage }, (assets) => {
                for (const name of Object.keys(assets).filter((file) => MAP.test(file))) {
                    maps.push([path.basename(name), assets[name].source()]);
                    compilation.deleteAsset(name);
                }
            });
        });
        compiler.hooks.afterEmit.tap("PrivateSourceMapsPlugin", () => {
            fs.rmSync(this.folder, { recursive: true, force: true });
            fs.mkdirSync(this.folder, { recursive: true });
            for (const [name, map] of maps) fs.writeFileSync(path.join(this.folder, name), map);
        });
    }
}

module.exports = { PrivateSourceMapsPlugin };
