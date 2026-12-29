// The files in public/ go into the client build as they are, at a fixed address (`public/favicon.ico` is `/favicon.ico`):
// for what browsers ask for by name. Everything the code itself names belongs in src/, where it gets a hash (AD-10).
const fs = require("node:fs");
const path = require("node:path");

class PublicFilesPlugin {
    constructor(folder) {
        this.folder = folder;
    }

    apply(compiler) {
        const { Compilation, sources } = compiler.webpack;
        compiler.hooks.thisCompilation.tap("PublicFilesPlugin", (compilation) => {
            const stage = Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL;
            compilation.hooks.processAssets.tap({ name: "PublicFilesPlugin", stage }, () => {
                compilation.contextDependencies.add(this.folder);
                for (const entry of fs.readdirSync(this.folder, { withFileTypes: true })) {
                    const { name } = entry;
                    // Everything here is public. Hidden files are the computer's own, or a secret put here by mistake.
                    if (name.startsWith(".")) continue;
                    if (!entry.isFile()) {
                        // Added, not thrown: that would end webpack's watch mode (scripts/dev.js).
                        compilation.errors.push(new Error(`public/${name}: only files belong in public/, no folders`));
                        continue;
                    }
                    compilation.emitAsset(name, new sources.RawSource(fs.readFileSync(path.join(this.folder, name))));
                }
            });
        });
    }
}

module.exports = { PublicFilesPlugin };
