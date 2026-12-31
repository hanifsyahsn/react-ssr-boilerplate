import path from "node:path";
import dotenv from "dotenv";
import { createApp } from "./app";
import { computeBuildId, resolveLiveReloadMode } from "./liveReload";
import { MAX_FAILURES_LOGGED_PER_MINUTE, log, logAsJson, perMinute } from "./log";
import { createShutdown } from "./shutdown";
import { readClientAssets } from "./clientAssets";
import { createMetrics, serveMetrics } from "./metrics";
import { DEFAULT_PORT, resolveStartupEnv } from "./startupEnv";

// Process entry point: reads the environment and starts listening. All
// behaviour lives in createApp() (src/server/app.tsx) so tests can build an
// app with explicit config instead of a real port and real env vars.
dotenv.config({ quiet: true }); // its own line about how many keys it read is of no use in the log

const PORT = process.env.PORT || DEFAULT_PORT;
// Longer than nginx keeps an idle connection to us (60 s, and since 1.29.7 it does so by default). Node's own 5 s would
// close one just as nginx sends the next visitor's request on it: a 502 now and then.
const KEEP_IDLE_CONNECTION_MS = 65_000;
const isDev = process.env.NODE_ENV !== "production"; // fixed at build time by webpack

// AD-39: refuse to start on a configuration that must not run. Printed and exited, not thrown: an uncaught
// error would print the minified bundle around it, and deploy.sh shows only the last log lines.
const refuse = (...reasons: string[]) => {
    for (const reason of reasons) console.error(`[server] refusing to start: ${reason}`);
    process.exit(1);
};
const { apiBaseUrl, mockAuth, metricsAddress, errors, warnings } = resolveStartupEnv(process.env, !isDev);
for (const message of warnings) console.warn(message);
if (errors.length > 0) refuse(...errors);

// AD-43: from here on one JSON object per line, for a log collector. The start-up lines above and below stay plain
// text: they are for whoever runs deploy.sh.
logAsJson(!isDev);

const { mode: liveReloadMode, warning } = resolveLiveReloadMode(process.env.LIVE_RELOAD, isDev);
if (warning) console.warn(warning);

// AD-40: only the exact "true" turns blocking off, so a typo leaves the page policy enforced.
const cspReportOnly = process.env.CSP_REPORT_ONLY === "true";
if (cspReportOnly) {
    console.warn(
        "CSP_REPORT_ONLY=true: the page policy only reports ([csp] lines), nothing is blocked. Remove it once the log is quiet."
    );
}

// AD-10: names of the hashed client files; fails at startup when the build is missing.
const clientDir = path.resolve(__dirname, "../../dist/client");
const clientAssets = readClientAssets(path.resolve(__dirname, "../../dist/client-assets.json"));

// A promise nobody waited for (two calls of a page's `fetchData`, the second fails while the first is awaited) would end
// the process, and with it every other visitor's request.
const mayLogRejection = perMinute(MAX_FAILURES_LOGGED_PER_MINUTE, () =>
    log("WARN", "[server] too many unhandled rejections, the rest of this minute is not logged")
);
process.on("unhandledRejection", (err) => {
    if (mayLogRejection()) log("ERROR", "[server] unhandled rejection", {}, err);
});

// Something broke outside any request: what the process still holds can't be trusted, so it ends, as Node does by itself.
// Logged first like every other error; without this it is plain text a log collector doesn't recognise.
process.on("uncaughtException", (err) => {
    log("ERROR", "[server] uncaught exception, stopping", {}, err);
    process.exit(1); // Docker starts the container again
});

const metrics = metricsAddress && createMetrics();

const app = createApp({
    isDev,
    apiBaseUrl,
    mockAuth,
    cspReportOnly,
    clientDir,
    clientAssets,
    sourceMapsDir: path.resolve(__dirname, "../../dist/source-maps"),
    liveReloadMode,
    hotBuild: isDev ? process.env.HOT_BUILD : undefined, // from scripts/dev.js
    metrics,
    buildId: computeBuildId([
        // The bundle names every page's hashed file, so it changes whenever one of them does.
        ...clientAssets.js.map((file) => path.join(clientDir, file)),
        path.join(clientDir, clientAssets.css),
        path.resolve(__dirname, "../../dist/server/server.js"),
    ]),
});

// Express hands a failed `listen` (the port is taken) to the same callback.
const server = app.listen(PORT, (error) => {
    if (error) refuse(`PORT=${PORT}: ${error.message}`);
    console.log(`Server is running on http://localhost:${PORT}`);
});
server.keepAliveTimeout = KEEP_IDLE_CONNECTION_MS;
if (metrics) serveMetrics(metrics, metricsAddress, (error) => refuse(`METRICS_ADDRESS: ${error.message}`));

// AD-15 / AD-18: deploy.sh stops the container with SIGTERM (30 s, then SIGKILL).
// In development an open tab's live reload stream must not hold up every restart.
const shutdown = createShutdown(server, isDev ? { graceMs: 300 } : {});
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
// scripts/dev.js stops the server by closing its channel. A signal ends it at once on Windows, also in the middle of
// answering a tab that is refreshing, which then stays blank.
if (isDev && process.connected) process.on("disconnect", () => shutdown("npm run dev"));
