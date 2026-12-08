import fs from "node:fs";

/** URL paths of the hashed client files (AD-10), e.g. `/_app/bundle.43be75b9.js`. */
export interface ClientAssets {
    js: string;
    css: string;
}

/** URL prefix of the hashed client files; served with a one-year immutable cache. */
export const CLIENT_ASSETS_PREFIX = "/_app/";

function isClientAssets(value: unknown): value is ClientAssets {
    if (typeof value !== "object" || value === null) return false;
    const { js, css } = value as Record<string, unknown>;
    return (
        typeof js === "string" &&
        typeof css === "string" &&
        js.startsWith(CLIENT_ASSETS_PREFIX) &&
        css.startsWith(CLIENT_ASSETS_PREFIX)
    );
}

/**
 * Reads `dist/client-assets.json`, written by the client build (webpack.assets.js).
 * Throws at startup rather than serve pages that name a bundle that isn't there.
 */
export function readClientAssets(file: string): ClientAssets {
    let parsed: unknown;
    try {
        parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (err) {
        throw new Error(`Cannot read ${file} (run npm run build first): ${(err as Error).message}`);
    }
    if (!isClientAssets(parsed)) {
        throw new Error(`${file} must be {"js": "${CLIENT_ASSETS_PREFIX}...", "css": "${CLIENT_ASSETS_PREFIX}..."}`);
    }
    return { js: parsed.js, css: parsed.css };
}
