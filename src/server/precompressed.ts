import fs from "node:fs";
import type { RequestHandler } from "express";

/** Best first: Brotli is about a tenth smaller than gzip. Browsers offer it on HTTPS and localhost only. */
const ENCODINGS = [
    { encoding: "br", extension: ".br" },
    { encoding: "gzip", extension: ".gz" },
] as const;

const CONTENT_TYPES: Record<string, string> = {
    js: "text/javascript; charset=utf-8",
    css: "text/css; charset=utf-8",
};

/** The files of `dir`, or none when it isn't there. */
function filesIn(dir: string): Set<string> {
    try {
        return new Set(fs.readdirSync(dir));
    } catch {
        return new Set();
    }
}

/**
 * In front of `express.static` for the hashed files (AD-10): points the request at the copy the build compressed
 * (webpack.precompress.js) when the browser accepts it. A development build has no copies and is served as it is.
 *
 * Only these files: pages carry the visitor's own data next to text from the URL, which compression can leak through
 * the answer's size (BREACH), and compressing the live reload stream would hold its messages back.
 */
export function servePrecompressed(dir: string): RequestHandler {
    // Read once: a build's files never change while its server runs. Also what keeps the path safe: a name from
    // the URL is only ever compared with this list, never joined to a path here.
    const files = filesIn(dir);
    return (req, res, next) => {
        const name = req.path.slice(1);
        const copies = ENCODINGS.filter(({ extension }) => files.has(`${name}${extension}`));
        if (copies.length === 0) return next();
        // On the plain answer too: a shared cache must never hand a compressed copy to a browser that can't read it.
        res.vary("Accept-Encoding");
        const chosen = copies.find(({ encoding }) => req.acceptsEncodings(encoding));
        if (!chosen) return next();
        res.set("Content-Encoding", chosen.encoding);
        res.type(CONTENT_TYPES[name.slice(name.lastIndexOf(".") + 1)] as string);
        req.url = `/${name}${chosen.extension}`;
        next();
    };
}
