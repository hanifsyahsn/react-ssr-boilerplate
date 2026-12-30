import { readFileSync, readdirSync } from "node:fs";
import { SourceMap } from "node:module";
import path from "node:path";

/** A place in one of our own scripts, as Chrome, Firefox and Safari write it: `https://host/_app/bundle.1a2b.js:1:4821`. */
const PLACE = /(?:https?:\/\/[^\s/()@]{1,255})?\/_app\/([\w.-]{1,100}\.js):(\d{1,7}):(\d{1,7})/g;

const filesIn = (folder: string): string[] => {
    try {
        return readdirSync(folder);
    } catch {
        return []; // `npm run dev` makes none
    }
};

/**
 * AD-43: turns places in the minified scripts into places in our own files, `src/pages/login/LoginPage.tsx:120:9`, with
 * the maps the build keeps apart from the public files (webpack.sourceMaps.js). A place in a file this build doesn't
 * have stays as it is: most often a tab from before the last deploy.
 */
export function stackReader(folder: string): (stack: string) => string {
    // Only names that are there: what a visitor sends never becomes part of a path.
    const known = new Set(filesIn(folder));
    const maps = new Map<string, SourceMap | undefined>(); // read at the first error in that script
    const mapOf = (script: string): SourceMap | undefined => {
        const file = `${script}.map`;
        if (!known.has(file)) return undefined;
        if (!maps.has(file)) {
            try {
                maps.set(file, new SourceMap(JSON.parse(readFileSync(path.join(folder, file), "utf8"))));
            } catch {
                maps.set(file, undefined); // a report without readable places is still a report
            }
        }
        return maps.get(file);
    };
    return (stack) =>
        stack.replace(PLACE, (place, script: string, line: string, column: string) => {
            const entry = mapOf(script)?.findEntry(Number(line) - 1, Number(column) - 1);
            if (!entry || !("originalSource" in entry) || !entry.originalSource) return place;
            return `${entry.originalSource.replace(/^\.\//, "")}:${entry.originalLine + 1}:${entry.originalColumn + 1}`;
        });
}
