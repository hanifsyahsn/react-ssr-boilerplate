// @vitest-environment node
import { describe, expect, it } from "vitest";
import { DEV_API_BASE_URL, resolveStartupEnv } from "./startupEnv";

const API = "http://api:8080";

// The two ways a process counts as production: the bundle was built for it, or NODE_ENV says so when it starts.
const PRODUCTION = [
    ["a production process", { NODE_ENV: "production" }, true],
    ["a development bundle started with NODE_ENV=production", { NODE_ENV: "production" }, false],
    ["a production bundle started without NODE_ENV", {}, true],
    ["a production bundle started with NODE_ENV=development", { NODE_ENV: "development" }, true],
] as const;

describe.each(PRODUCTION)("start-up guards (AD-39): %s", (_name, nodeEnv, builtForProduction) => {
    const start = (env: NodeJS.ProcessEnv) => resolveStartupEnv({ ...nodeEnv, ...env }, builtForProduction);

    it("starts against the backend in API_BASE_URL, without a warning", () => {
        expect(start({ API_BASE_URL: API })).toEqual({ apiBaseUrl: API, mockAuth: false, errors: [], warnings: [] });
    });

    it.each([undefined, "", "   "])("refuses to start with API_BASE_URL %j, naming the key", (value) => {
        expect(start({ API_BASE_URL: value }).errors).toEqual([expect.stringContaining("API_BASE_URL is not set")]);
    });

    it("refuses MOCK_AUTH=true, naming the flag that allows it", () => {
        const { errors } = start({ API_BASE_URL: API, MOCK_AUTH: "true" });
        expect(errors).toEqual([expect.stringMatching(/MOCK_AUTH=true.*ALLOW_MOCK_AUTH_IN_PRODUCTION=true/)]);
    });

    it.each(["", "1", "yes", "TRUE", "false"])(
        "still refuses the mock when the flag is %j, not exactly true",
        (flag) => {
            const { errors } = start({ API_BASE_URL: API, MOCK_AUTH: "true", ALLOW_MOCK_AUTH_IN_PRODUCTION: flag });
            expect(errors).toHaveLength(1);
        }
    );

    it("runs the mock when both flags are true, and still warns about it", () => {
        const result = start({ API_BASE_URL: API, MOCK_AUTH: "true", ALLOW_MOCK_AUTH_IN_PRODUCTION: "true" });
        expect(result).toMatchObject({ apiBaseUrl: API, mockAuth: true, errors: [] });
        expect(result.warnings).toEqual([expect.stringContaining("MOCK_AUTH=true")]);
    });

    it("needs API_BASE_URL even when the mock is allowed", () => {
        const { errors } = start({ MOCK_AUTH: "true", ALLOW_MOCK_AUTH_IN_PRODUCTION: "true" });
        expect(errors).toEqual([expect.stringContaining("API_BASE_URL is not set")]);
    });

    it("reports every problem at once, so one restart is enough to fix them", () => {
        expect(start({ MOCK_AUTH: "true" }).errors).toHaveLength(2);
    });

    it("the flag alone never turns the mock on", () => {
        const result = start({ API_BASE_URL: API, ALLOW_MOCK_AUTH_IN_PRODUCTION: "true" });
        expect(result).toEqual({ apiBaseUrl: API, mockAuth: false, errors: [], warnings: [] });
    });
});

describe("start-up in development (AD-39)", () => {
    const start = (env: NodeJS.ProcessEnv) => resolveStartupEnv({ NODE_ENV: "development", ...env }, false);

    it("runs the mock without the second flag, with a warning", () => {
        const result = start({ API_BASE_URL: API, MOCK_AUTH: "true" });
        expect(result).toMatchObject({ apiBaseUrl: API, mockAuth: true, errors: [] });
        expect(result.warnings).toEqual([expect.stringContaining("MOCK_AUTH=true")]);
    });

    it("runs the mock without API_BASE_URL (no backend needed), saying where other /api requests go", () => {
        const result = start({ MOCK_AUTH: "true" });
        expect(result).toMatchObject({ apiBaseUrl: DEV_API_BASE_URL, mockAuth: true, errors: [] });
        expect(result.warnings).toContainEqual(expect.stringContaining(DEV_API_BASE_URL));
    });

    it("refuses to start without API_BASE_URL when there is no mock either, naming the key", () => {
        expect(start({}).errors).toEqual([expect.stringContaining("API_BASE_URL is not set")]);
    });
});

describe("where the metrics are served (METRICS_ADDRESS)", () => {
    const start = (env: NodeJS.ProcessEnv) =>
        resolveStartupEnv({ NODE_ENV: "production", API_BASE_URL: API, ...env }, true);

    it.each([undefined, "", "  "])("nowhere when it is %j: they are off unless asked for", (value) => {
        expect(start({ METRICS_ADDRESS: value })).toMatchObject({ metricsAddress: undefined, errors: [] });
    });

    it.each([
        [":9091", { port: 9091 }],
        ["127.0.0.1:9091", { host: "127.0.0.1", port: 9091 }],
        ["localhost:9091", { host: "localhost", port: 9091 }],
        ["[::1]:9091", { host: "::1", port: 9091 }],
        [" :9091 ", { port: 9091 }],
    ])("%j is understood", (value, address) => {
        const { metricsAddress, errors } = start({ METRICS_ADDRESS: value });
        expect(errors).toEqual([]);
        expect(metricsAddress).toEqual(address);
    });

    it.each(["9091", "true", ":0", ":65536", "http://x:9091", ":9091/metrics", "::1:9091"])(
        "refuses to start with %j, naming the key: a typo must not leave them off unnoticed",
        (value) => {
            expect(start({ METRICS_ADDRESS: value }).errors).toEqual([
                expect.stringContaining(`METRICS_ADDRESS=${value} is not an address`),
            ]);
        }
    );

    it.each([
        ["the default one", {}, ":3000"],
        ["the one in PORT", { PORT: "8000" }, "127.0.0.1:8000"],
    ])("refuses the port of the app itself, %s", (_which, env, value) => {
        expect(start({ ...env, METRICS_ADDRESS: value }).errors).toEqual([
            expect.stringContaining("METRICS_ADDRESS has the port of the app itself"),
        ]);
    });
});
