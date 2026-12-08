import path from "node:path";
import dotenv from "dotenv";
import { createApp } from "./app";
import { computeBuildId, resolveLiveReloadMode } from "./liveReload";
import { createShutdown } from "./shutdown";
import { readClientAssets } from "./clientAssets";

// Process entry point: reads the environment and starts listening. All
// behaviour lives in createApp() (src/server/app.tsx) so tests can build an
// app with explicit config instead of a real port and real env vars.
dotenv.config();

const PORT = process.env.PORT || 3000;
const isDev = process.env.NODE_ENV !== "production";

const { mode: liveReloadMode, warning } = resolveLiveReloadMode(process.env.LIVE_RELOAD, isDev);
if (warning) console.warn(warning);

// AD-10: names of the hashed client files; fails at startup when the build is missing.
const clientDir = path.resolve(__dirname, "../../dist/client");
const clientAssets = readClientAssets(path.resolve(__dirname, "../../dist/client-assets.json"));

const mockAuth = process.env.MOCK_AUTH === "true";
if (mockAuth) console.warn("MOCK_AUTH=true: session endpoints are served by the in-process mock, not the backend.");

const app = createApp({
    isDev,
    apiBaseUrl: process.env.API_BASE_URL as string,
    mockAuth,
    clientDir,
    clientAssets,
    liveReloadMode,
    buildId: computeBuildId([
        path.join(clientDir, clientAssets.js),
        path.join(clientDir, clientAssets.css),
        path.resolve(__dirname, "../../dist/server/server.js"),
    ]),
});

const server = app.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
});

// AD-15 / AD-18: deploy.sh stops the container with SIGTERM (30 s, then SIGKILL).
const shutdown = createShutdown(server);
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
