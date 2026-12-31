import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

// AD-13: tests see the same __APP_VERSION__ as the webpack bundles (both read package.json).
const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
    define: { __APP_VERSION__: JSON.stringify(version) },
    test: {
        // Browser-like by default (components, store, API client). Server tests
        // opt into Node with a `// @vitest-environment node` comment at the top.
        environment: "jsdom",
        setupFiles: ["./src/test/setup.ts"],
        include: ["src/**/*.test.{ts,tsx}"],
        // Long page flows take a few seconds alone and pass the default 5 s in the full parallel run on a busy machine.
        testTimeout: 15_000,
        restoreMocks: true,
        unstubGlobals: true,
        coverage: {
            provider: "v8",
            include: ["src/**/*.{ts,tsx}"],
            exclude: [
                "src/**/*.test.{ts,tsx}",
                "src/test/**",
                "src/types/**",
                // Process entry point: only reads env vars and calls listen().
                // Everything it wires up is covered through createApp().
                "src/server/server.tsx",
                // Hands webpack's own variables to hotUpdate.ts; runs in e2e/hot.spec.ts.
                "src/client/hot.ts",
            ],
            reporter: ["text", "html", "lcov"],
            // CI fails when coverage drops below these. Raise them, never lower
            // them to make a change pass: add the missing behaviour test instead.
            thresholds: {
                lines: 95,
                statements: 95,
                functions: 95,
                branches: 90,
            },
        },
    },
});
