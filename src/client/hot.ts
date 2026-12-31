// Development only, put in front of the app by webpack.hot.js: takes over what was just saved without loading the page
// again, so what was typed stays. The page's inline script (src/server/liveReload.ts) hears of a new build and asks here.
import { hotUpdater } from "./hotUpdate";

/** webpack's own. */
declare const __webpack_hash__: string;
declare const module: { hot: { check: (apply: true) => Promise<unknown[] | null> } };

declare global {
    interface Window {
        __hotUpdate?: ReturnType<typeof hotUpdater>;
    }
}

window.__hotUpdate = hotUpdater({ build: () => __webpack_hash__, next: () => module.hot.check(true) });
