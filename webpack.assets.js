// AD-10: the client bundle and stylesheet carry a hash of their content in their name, so a
// page only ever loads the files it was built with. The server reads their names from
// dist/client-assets.json, which this plugin writes after every client build.
const fs = require("node:fs");
const path = require("node:path");

/** The one hashed bundle and the one stylesheet under `_app/`, as URL paths. Throws otherwise. */
function clientAssetsManifest(files) {
    const pick = (ext) => {
        const found = files.filter((file) => file.startsWith("_app/") && file.endsWith(ext));
        if (found.length !== 1) {
            throw new Error(`client-assets.json: expected one _app/*${ext}, found ${found.length ? found.join(", ") : "none"}`);
        }
        return `/${found[0]}`;
    };
    return { js: pick(".js"), css: pick(".css") };
}

class ClientAssetsManifestPlugin {
    constructor(file) {
        this.file = file;
    }

    apply(compiler) {
        // afterEmit is async: an error thrown here fails the build (a done hook would only log it).
        compiler.hooks.afterEmit.tap("ClientAssetsManifestPlugin", (compilation) => {
            if (compilation.errors.length > 0) return;
            const manifest = clientAssetsManifest(compilation.getAssets().map((asset) => asset.name));
            fs.mkdirSync(path.dirname(this.file), { recursive: true });
            fs.writeFileSync(this.file, `${JSON.stringify(manifest)}\n`);
        });
    }
}

module.exports = { clientAssetsManifest, ClientAssetsManifestPlugin };
