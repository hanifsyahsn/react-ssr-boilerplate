// What an open tab does with a save (`npm run dev`), started by hot.ts.

/** webpack's side: the build this page runs, and the step to the next one with the modules it changed. */
export interface Hot {
    build: () => string;
    /** Null: there is no next one. Throws when something changed that isn't a component (the store, the routes). */
    next: () => Promise<unknown[] | null>;
}

const stylesheet = () => document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]');

/** The new stylesheet next to the old one until it is there: the page is never without. */
function changeStyles(css: string): Promise<boolean> {
    const old = stylesheet();
    if (!old) return Promise.resolve(false);
    return new Promise((resolve) => {
        const next = document.createElement("link");
        next.rel = "stylesheet";
        next.href = css;
        next.onload = () => {
            old.remove();
            resolve(true);
        };
        next.onerror = () => resolve(false);
        old.after(next);
    });
}

async function update(hot: Hot, build: string, css: string): Promise<boolean> {
    let changed = stylesheet()?.getAttribute("href") !== css;
    if (changed && !(await changeStyles(css))) return false;
    // One step per save: a tab that missed some takes them one after the other.
    const seen = new Set<string>();
    while (hot.build() !== build) {
        if (seen.has(hot.build())) return false; // in a circle
        seen.add(hot.build());
        const modules = await hot.next();
        if (!modules) return false;
        if (modules.length > 0) changed = true;
    }
    // Nothing new for the browser: the server's own code changed, and with it perhaps the HTML.
    return changed;
}

/** Returns what goes on to `build` with the stylesheet `css`. False: it can't, only loading the page again helps. */
export function hotUpdater(hot: Hot): (build: string, css: string) => Promise<boolean> {
    let last: Promise<unknown> = Promise.resolve();
    return (build, css) => {
        // Saved again while the save before is being taken over: one after the other.
        const mine = last.then(() => update(hot, build, css)).catch(() => false);
        last = mine;
        return mine;
    };
}
