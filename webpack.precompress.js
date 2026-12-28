// The hashed JS and CSS compressed once, at build time: `<name>.br` and `<name>.gz` next to the file, which the
// server picks by what the browser accepts (src/server/precompressed.ts). Built in advance, so the strongest and
// slowest level costs nothing per request. Fonts are left out: `.woff2` is compressed already.
const zlib = require("node:zlib");

const COMPRESSED_NAME = /^_app\/.+\.(js|css)$/;

/** The compressed copies worth shipping for one file: `[extension, content]`, never one that isn't smaller. */
function compressedCopies(name, content) {
    if (!COMPRESSED_NAME.test(name)) return [];
    const copies = [
        [".br", zlib.brotliCompressSync(content, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } })],
        [".gz", zlib.gzipSync(content, { level: 9 })],
    ];
    return copies.filter(([, copy]) => copy.length < content.length);
}

class PrecompressPlugin {
    apply(compiler) {
        const { Compilation, sources } = compiler.webpack;
        compiler.hooks.thisCompilation.tap("PrecompressPlugin", (compilation) => {
            // After the content hashes are final (OPTIMIZE_HASH renames the files).
            const stage = Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_TRANSFER;
            compilation.hooks.processAssets.tap({ name: "PrecompressPlugin", stage }, (assets) => {
                for (const [name, source] of Object.entries(assets)) {
                    for (const [extension, copy] of compressedCopies(name, source.buffer())) {
                        compilation.emitAsset(`${name}${extension}`, new sources.RawSource(copy));
                    }
                }
            });
        });
    }
}

module.exports = { compressedCopies, PrecompressPlugin };
