// `npm run dev`: webpack stays on and rebuilds only what a saved file touches, for the browser and for the server, and
// the server starts again when something came out different. Open tabs take over what they can (webpack.hot.js) and
// refresh by themselves for the rest (src/server/liveReload.ts).
const { spawn } = require("node:child_process");
const path = require("node:path");
const webpack = require("webpack");

/** The server needs about 0.3 s to stop; later than this it hangs. */
const FORCE_STOP_MS = 2000;

/**
 * Returns a function that ends it all. `startServer` starts the built server, with a channel, and returns its process (`browserHash`: see below); `failed` is called
 * when webpack gave up and watches no longer.
 */
function dev({ configs, startServer, log, failed }) {
    let server;
    let forceStop;
    let startAgain = false;
    let changed = false;
    let closed = false;
    const broken = new Set();
    /** The files of each build as it is now, and the ones the running server was started with. */
    const files = new Map();
    let inUse = new Set();
    /** Every step from one build to the next (webpack.hot.js) since the start: a tab that was asleep takes them all. */
    const updates = new Set();
    /** webpack's name for the browser build as it is now, which the page compares with its own. */
    let browserHash;

    const start = () => {
        server = startServer({ browserHash });
        server.once("exit", (code) => {
            clearTimeout(forceStop);
            server = undefined;
            if (closed) return;
            // Only now: the port is free once the old one is really gone.
            if (startAgain) {
                startAgain = false;
                start();
            } else {
                log(`[dev] the server stopped by itself (code ${code}). It starts again after the next save.`);
            }
        });
    };

    const restart = () => {
        if (!server) return start();
        startAgain = true;
        // It finishes what it is answering and ends (src/server/server.tsx), or is ended when it doesn't.
        if (!server.connected) return; // on its way out already
        server.disconnect();
        forceStop = setTimeout(() => server?.kill("SIGKILL"), FORCE_STOP_MS);
    };

    const compiler = webpack(
        // The running server keeps the files it knows: a build with an error writes nothing (emitOnErrors), and one that
        // is fine while the other isn't doesn't clean them away.
        configs.map((config) => ({
            ...config,
            output: {
                ...config.output,
                clean: config.output.clean && {
                    keep: (file) => inUse.has(file) || updates.has(file) || file === config.output.clean.keep,
                },
            },
            optimization: { ...config.optimization, emitOnErrors: false },
        }))
    );
    const watching = compiler.watch({ aggregateTimeout: 50 }, (error, result) => {
        if (closed) return;
        if (error) {
            // Not an error in the code: webpack closed its watchers, no save would do anything any more.
            log(`[dev] webpack failed and stopped, start npm run dev again: ${error.stack}`);
            closed = true;
            server?.kill("SIGKILL");
            failed();
            return;
        }
        // Only the builds this save touched are in here: one that was broken before stays broken until it is.
        for (const stats of result.stats) {
            const { compilation } = stats;
            if (stats.hasErrors()) broken.add(compilation.compiler);
            else broken.delete(compilation.compiler);
            if (compilation.emittedAssets.size > 0) changed = true;
            files.set(compilation.compiler, Object.keys(compilation.assets));
            if (!stats.hasErrors()) {
                for (const file of Object.keys(compilation.assets))
                    if (file.includes(".hot-update.")) updates.add(file);
                if (compilation.name === "browser") browserHash = stats.hash;
            }
            if (stats.hasErrors() || stats.hasWarnings())
                log(stats.toString({ preset: "errors-warnings", colors: Boolean(process.stdout.isTTY) }));
        }
        if (broken.size > 0) {
            log(
                `[dev] not built. ${server ? "The last version that worked keeps running." : "The server starts once this is fixed."}`
            );
            return;
        }
        if (server && !changed) return;
        changed = false;
        inUse = new Set([...files.values()].flat());
        const times = result.stats.map(({ startTime, endTime }) => endTime - startTime);
        log(`[dev] built in ${Math.max(...times)} ms`);
        restart();
    });

    return () => {
        closed = true;
        server?.kill("SIGKILL");
        return new Promise((resolve) => watching.close(resolve));
    };
}

module.exports = { dev };

if (require.main === module) {
    const root = path.join(__dirname, "..");
    // Before the configs are read: they choose by it, also whether the built server is a development one.
    process.env.NODE_ENV = "development";
    const { hotConfigs } = require("../webpack.hot.js");
    const close = dev({
        configs: [...hotConfigs(require("../webpack.client.js")), require("../webpack.server.js")],
        startServer: ({ browserHash }) =>
            spawn(process.execPath, ["--enable-source-maps", "dist/server/server.js"], {
                cwd: root,
                env: { ...process.env, HOT_BUILD: browserHash },
                stdio: ["inherit", "inherit", "inherit", "ipc"],
            }),
        log: console.log,
        failed: () => process.exit(1),
    });
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
        process.once(signal, () => {
            void close();
            process.exit();
        });
    }
}
