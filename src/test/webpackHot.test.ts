// @vitest-environment node
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import type { Configuration } from "webpack";

// Hot replacement is for `npm run dev` alone (webpack.hot.js). That it works: e2e/hot.spec.ts.
const require = createRequire(import.meta.url);
const client = require("../../webpack.client.js") as Configuration & { entry: Record<string, string> };
const { hotConfigs } = require("../../webpack.hot.js") as {
    hotConfigs: (config: object) => (Configuration & { entry: Record<string, string | string[]> })[];
};

const names = (config: Configuration) => (config.plugins ?? []).map((plugin) => plugin?.constructor.name);
const HOT = ["HotModuleReplacementPlugin", "ReactRefreshPlugin"];

describe("hot replacement in development", () => {
    it("is not in the build users get", () => {
        expect(JSON.stringify(client.entry)).not.toContain("hot");
        expect(JSON.stringify(client.module)).not.toContain("refresh");
        for (const plugin of HOT) expect(names(client)).not.toContain(plugin);
    });

    it("leaves the push service worker alone: hot code in it would make the browser install it anew at every save", () => {
        const [app, worker] = hotConfigs(client);
        expect(Object.keys(app.entry)).toEqual(["main"]);
        expect(names(app)).toEqual(expect.arrayContaining(HOT));
        expect(Object.keys(worker.entry)).toEqual(["sw"]);
        expect(names(worker)).toEqual(["DefinePlugin"]);
        // Two builds in one folder: neither cleans the other's files away.
        expect(app.output?.clean).toEqual({ keep: "sw.js" });
        expect(worker.output?.clean).toBe(false);
    });

    it("keeps its steps out of the folder browsers never ask for again: a new start on the same code uses a name twice", () => {
        const [{ output }] = hotConfigs(client);
        expect(output?.hotUpdateMainFilename).toMatch(/^hot\//);
        expect(output?.hotUpdateChunkFilename).toMatch(/^hot\//);
    });

    it("says so when the client build gets another entry, instead of dropping it", () => {
        expect(() => hotConfigs({ ...client, entry: { main: "./a.ts", sw: "./b.ts", admin: "./c.ts" } })).toThrow(
            /webpack\.hot/
        );
    });
});
