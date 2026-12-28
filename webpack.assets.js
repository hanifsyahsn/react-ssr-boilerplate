// AD-10: the client's files carry a hash of their content in their name, so a page only ever loads the files it was
// built with. The server reads their names from dist/client-assets.json, which this plugin writes after every client build.
const fs = require("node:fs");
const path = require("node:path");

/** Entry of the app in webpack.client.js, and the prefix of a page's chunk name in src/routes.ts. */
const APP_ENTRY = "main";
const PAGE_PREFIX = "page-";

const scriptsOf = (files) => files.filter((file) => file.startsWith("_app/") && file.endsWith(".js")).map((file) => `/${file}`);

/**
 * From `{ <chunk group name>: [emitted files] }`: the scripts every page needs (in loading order), the one stylesheet
 * and each page's own scripts, as URL paths. Throws when the app has no script or not exactly one stylesheet.
 */
function clientAssetsManifest(groups) {
    const js = scriptsOf(groups[APP_ENTRY] ?? []);
    if (js.length === 0) throw new Error("client-assets.json: the app has no _app/*.js");
    const css = [...new Set(Object.values(groups).flat())].filter((file) => file.startsWith("_app/") && file.endsWith(".css"));
    // One stylesheet for all pages: a page's own would arrive after its HTML, which would show unstyled first.
    if (css.length !== 1) throw new Error(`client-assets.json: expected one _app/*.css, found ${css.length ? css.join(", ") : "none"}`);
    const pages = {};
    for (const [name, files] of Object.entries(groups)) {
        if (!name.startsWith(PAGE_PREFIX)) continue;
        const own = scriptsOf(files).filter((file) => !js.includes(file));
        // Something else imports the page directly, so its code went into the bundle of every page.
        if (own.length === 0) throw new Error(`client-assets.json: ${name} has no file of its own, is the page imported outside src/routes.ts?`);
        pages[name.slice(PAGE_PREFIX.length)] = own;
    }
    return { js, css: `/${css[0]}`, pages };
}

class ClientAssetsManifestPlugin {
    constructor(file) {
        this.file = file;
    }

    apply(compiler) {
        // afterEmit is async: an error thrown here fails the build (a done hook would only log it).
        compiler.hooks.afterEmit.tap("ClientAssetsManifestPlugin", (compilation) => {
            if (compilation.errors.length > 0) return;
            const groups = Object.fromEntries([...compilation.namedChunkGroups].map(([name, group]) => [name, group.getFiles()]));
            fs.mkdirSync(path.dirname(this.file), { recursive: true });
            fs.writeFileSync(this.file, `${JSON.stringify(clientAssetsManifest(groups))}\n`);
        });
    }
}

module.exports = { clientAssetsManifest, ClientAssetsManifestPlugin };
