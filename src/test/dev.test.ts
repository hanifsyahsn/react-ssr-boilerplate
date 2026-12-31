// @vitest-environment node
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Compiler, HotModuleReplacementPlugin } from "webpack";
import pkg from "../../package.json";

// `npm run dev` (scripts/dev.js) with the real webpack in watch mode, on two tiny builds in a folder of its own. Only
// the server is a stand-in: it notes when it is started and stopped.
const require = createRequire(import.meta.url);
const { dev } = require("../../scripts/dev.js") as {
    dev: (options: {
        configs: object[];
        startServer: (info: { browserHash?: string }) => FakeServer;
        log: (line: string) => void;
        failed: () => void;
    }) => () => Promise<void>;
};

const { PublicFilesPlugin } = require("../../webpack.public.js");
const { ClientAssetsManifestPlugin } = require("../../webpack.assets.js");

class FakeServer extends EventEmitter {
    kill = vi.fn();
    connected = true;
    /** How dev.js asks it to stop. */
    disconnect = vi.fn(() => {
        this.connected = false;
    });
    /** The process is gone. */
    end = (code: number | null = null) => this.emit("exit", code);
}

const WAIT = { timeout: 20_000 };
/** For what must not happen after a build. */
const quiet = () => new Promise((resolve) => setTimeout(resolve, 200));

// Real builds: on a machine that is busy with the other tests each may take seconds.
describe("npm run dev", { timeout: 45_000 }, () => {
    let folder: string;
    let servers: FakeServer[];
    /** What each server is told about the browser's build. */
    let hashes: (string | undefined)[];
    /** With hot replacement, like webpack.hot.js. */
    let hot: boolean;
    let lines: string[];
    let builds: Record<string, number>;
    let close: () => Promise<void>;
    let ownPlugins: object[];
    const failed = vi.fn();

    const save = (name: "browser" | "server", code: string) => writeFileSync(path.join(folder, `${name}.js`), code);
    /** As in the real client build: a file whose content changes gets another name, and the old one is cleaned away. */
    const hashed = "main.[contenthash:8].js";
    const files = (name: "browser" | "server") => readdirSync(path.join(folder, "dist", name));
    const built = (name: "browser" | "server") =>
        files(name)
            .map((file) => readFileSync(path.join(folder, "dist", name, file), "utf8"))
            .join();
    const config = (name: string) => ({
        name,
        mode: "development",
        devtool: false,
        context: folder,
        entry: `./${name}.js`,
        output: {
            path: path.join(folder, "dist", name),
            clean: hot ? { keep: "sw.js" } : true,
            filename: name === "browser" ? hashed : "main.js",
        },
        plugins: [
            ...(name === "browser" ? ownPlugins : []),
            ...(name === "browser" && hot ? [new HotModuleReplacementPlugin()] : []),
            {
                apply: (compiler: Compiler) => {
                    compiler.hooks.done.tap("count", () => {
                        builds[name] = (builds[name] ?? 0) + 1;
                    });
                    compiler.hooks.afterEmit.tap("fail", () => {
                        if (existsSync(path.join(folder, "plugin-throws"))) throw new Error("a plugin threw");
                    });
                },
            },
        ],
    });
    /** Saves something and waits until webpack has built it, whatever came out. */
    async function saveAndBuild(name: "browser" | "server", code: string) {
        const before = builds[name];
        save(name, code);
        await vi.waitFor(() => expect(builds[name]).toBeGreaterThan(before), WAIT);
        await quiet();
    }
    /** With a moment more: webpack starts to watch only after it has said that the build is ready. */
    async function started(count: number) {
        await vi.waitFor(() => expect(servers).toHaveLength(count), WAIT);
        await quiet();
    }
    const said = (text: string) => vi.waitFor(() => expect(lines.join("\n")).toContain(text), WAIT);

    function run() {
        close = dev({
            configs: [config("browser"), config("server")],
            startServer: ({ browserHash }) => {
                hashes.push(browserHash);
                const server = new FakeServer();
                servers.push(server);
                return server;
            },
            log: (line) => lines.push(line),
            failed,
        });
    }

    beforeEach(() => {
        folder = mkdtempSync(path.join(os.tmpdir(), "dev-"));
        servers = [];
        hashes = [];
        hot = false;
        lines = [];
        builds = {};
        ownPlugins = [];
        failed.mockClear();
        close = async () => {};
        save("browser", "console.log('browser 1')");
        save("server", "console.log('server 1')");
    });
    afterEach(async () => {
        await close();
        vi.restoreAllMocks();
        rmSync(folder, { recursive: true, force: true });
    });

    it("starts the server once, when both builds are ready", async () => {
        run();
        await started(1);
        expect(built("browser")).toContain("browser 1");
        expect(built("server")).toContain("server 1");
        await quiet();
        expect(servers).toHaveLength(1);
    });

    it.each(["browser", "server"] as const)(
        "starts the server again after a change for the %s, once the old one is gone and its port is free",
        async (name) => {
            run();
            await started(1);
            save(name, "console.log('changed')");
            await vi.waitFor(() => expect(servers[0].disconnect).toHaveBeenCalledTimes(1), WAIT);
            expect(built(name)).toContain("changed");
            expect(servers).toHaveLength(1);
            servers[0].end();
            await started(2);
            expect(lines.join("\n")).not.toContain("stopped by itself");
            expect(servers[0].kill).not.toHaveBeenCalled(); // it could finish what it was answering
        }
    );

    it("leaves the next server alone once the one before has stopped as asked", async () => {
        run();
        await started(1);
        await saveAndBuild("server", "console.log('server 2')");
        servers[0].end();
        await started(2);
        await new Promise((resolve) => setTimeout(resolve, 2500)); // longer than dev.js gives a server to stop
        expect(servers[1].kill).not.toHaveBeenCalled();
    });

    it("ends a server that doesn't stop when asked, and starts one new one, also after a second change meanwhile", async () => {
        run();
        await started(1);
        await saveAndBuild("server", "console.log('server 2')");
        await saveAndBuild("server", "console.log('server 3')");
        expect(servers[0].disconnect).toHaveBeenCalledTimes(1);
        await vi.waitFor(() => expect(servers[0].kill).toHaveBeenCalledWith("SIGKILL"), WAIT);
        servers[0].end();
        await started(2);
        await quiet();
        expect(servers).toHaveLength(2);
        expect(servers[1].disconnect).not.toHaveBeenCalled();
    });

    it("leaves the server alone when a save changes nothing", async () => {
        run();
        await started(1);
        await saveAndBuild("server", "console.log('server 1')");
        expect(servers[0].disconnect).not.toHaveBeenCalled();
    });

    it("keeps the version that worked, its files too, while the code has an error, and says what is wrong", async () => {
        run();
        await started(1);
        await saveAndBuild("browser", "console.log('half");
        await said("Module parse failed");
        await said("The last version that worked keeps running");
        expect(built("browser")).toContain("browser 1");
        expect(servers[0].disconnect).not.toHaveBeenCalled();

        // The other build is fine, but the site as a whole still isn't.
        await saveAndBuild("server", "console.log('server 2')");
        expect(built("server")).toContain("server 2");
        expect(servers[0].disconnect).not.toHaveBeenCalled();

        // Back to what it was: that build gives nothing new, but the server's change is still waiting.
        save("browser", "console.log('browser 1')");
        await vi.waitFor(() => expect(servers[0].disconnect).toHaveBeenCalledTimes(1), WAIT);
    });

    it("keeps the files an open page still asks for while the server's code has an error, and cleans them up later", async () => {
        run();
        await started(1);
        const inUse = files("browser");
        await saveAndBuild("server", "console.log('half");
        expect(built("server")).toContain("server 1"); // a file that keeps its name isn't overwritten either
        await saveAndBuild("browser", "console.log('browser 2')");
        await saveAndBuild("browser", "console.log('browser 3')");
        expect(files("browser")).toEqual(expect.arrayContaining(inUse));
        expect(built("browser")).not.toContain("browser 2"); // never served

        save("server", "console.log('server 2')");
        await vi.waitFor(() => expect(servers[0].disconnect).toHaveBeenCalledTimes(1), WAIT);
        servers[0].end();
        await started(2);
        await saveAndBuild("browser", "console.log('browser 4')");
        expect(built("browser")).not.toContain("browser 1");
    });

    it("tells each server which browser build it serves, and keeps every step between them for a tab that was asleep", async () => {
        hot = true;
        mkdirSync(path.join(folder, "dist", "browser"), { recursive: true });
        writeFileSync(path.join(folder, "dist", "browser", "sw.js"), "another build's file");
        writeFileSync(path.join(folder, "dist", "browser", "main.old.hot-update.js"), "from the last time");
        run();
        await started(1);
        const now = Date.now;
        for (const n of [2, 3, 4]) {
            // webpack keeps old files for 10 seconds by itself; a tab sleeps longer.
            vi.spyOn(Date, "now").mockImplementation(() => now() + n * 60_000);
            save("browser", `console.log('browser ${n}')`);
            await vi.waitFor(() => expect(servers[n - 2].disconnect).toHaveBeenCalledTimes(1), WAIT);
            servers[n - 2].end();
            await started(n);
        }
        expect(new Set(hashes).size).toBe(4);
        const steps = files("browser").filter((file) => file.endsWith(".hot-update.json"));
        expect(steps.sort()).toEqual(
            hashes
                .slice(0, 3)
                .map((hash) => `main.${hash}.hot-update.json`)
                .sort()
        );
        expect(files("browser")).toContain("sw.js");
        expect(files("browser")).not.toContain("main.old.hot-update.js");
        expect(files("browser").filter((file) => /^main\.\w{8}\.js$/.test(file)).length).toBeLessThan(4);
    });

    it("shows a mistake our own build plugins find like any other error, and goes on once it is fixed", async () => {
        const folderInPublic = path.join(folder, "public", "images");
        mkdirSync(folderInPublic, { recursive: true });
        ownPlugins = [new PublicFilesPlugin(path.join(folder, "public"))];
        run();
        await said("public/images: only files belong in public/");
        await said("The server starts once this is fixed");
        rmSync(folderInPublic, { recursive: true });
        await started(1);
        expect(failed).not.toHaveBeenCalled();
    });

    it("goes on after a client build the server can't use, and leaves the list of files as it was", async () => {
        const list = path.join(folder, "client-assets.json");
        ownPlugins = [new ClientAssetsManifestPlugin(list)];
        run();
        await said("client-assets.json: the app has no _app/*.js");
        await said("The server starts once this is fixed");
        expect(existsSync(list)).toBe(false);
        expect(failed).not.toHaveBeenCalled();
        await saveAndBuild("browser", "console.log('browser 2')"); // still watching
    });

    it("ends, with the server, when webpack itself gives up, instead of looking alive and ignoring every save", async () => {
        run();
        await started(1);
        writeFileSync(path.join(folder, "plugin-throws"), "");
        save("browser", "console.log('browser 2')");
        await vi.waitFor(() => expect(failed).toHaveBeenCalledTimes(1), WAIT);
        expect(lines.join("\n")).toMatch(/start npm run dev again: .*a plugin threw/);
        expect(servers[0].kill).toHaveBeenCalledWith("SIGKILL");
    });

    it("waits with the server when the very first build has an error", async () => {
        save("server", "console.log('half");
        run();
        await said("The server starts once this is fixed");
        expect(servers).toHaveLength(0);
        save("server", "console.log('server 1')");
        await started(1);
    });

    it("says so when the server stops by itself, and starts it after the next save, changed or not", async () => {
        run();
        await started(1);
        servers[0].end(1);
        await said("stopped by itself (code 1)");
        expect(servers).toHaveLength(1);
        save("server", "console.log('server 1')");
        await started(2);
    });

    it("ends the server with it, and starts no new one", async () => {
        run();
        await started(1);
        await close();
        expect(servers[0].kill).toHaveBeenCalledWith("SIGKILL");
        servers[0].end();
        expect(servers).toHaveLength(1);
        expect(lines.join("\n")).not.toContain("stopped by itself");
    });

    it("is what the script runs", () => {
        expect(pkg.scripts.dev).toBe("node scripts/dev.js");
    });
});
