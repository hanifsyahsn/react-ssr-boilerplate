import { afterEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import {
    DEFAULT_RUNTIME_CONFIG,
    RuntimeConfigProvider,
    browserRuntimeConfig,
    runtimeConfigFrom,
    useRuntimeConfig,
} from "./runtimeConfig";

function ShowMock() {
    return <p>mock: {String(useRuntimeConfig().mockAuth)}</p>;
}

describe("runtime config (AD-29)", () => {
    afterEach(() => {
        delete window.__APP_CONFIG__;
    });

    it("maps only the listed keys from the server's config: nothing else reaches the browser", () => {
        const serverConfig = { mockAuth: true, apiBaseUrl: "http://internal-api:8080", isDev: false, buildId: "x" };

        expect(runtimeConfigFrom(serverConfig)).toEqual({ mockAuth: true });
    });

    it("is not mock mode unless MOCK_AUTH was exactly true", () => {
        expect(runtimeConfigFrom({})).toEqual({ mockAuth: false });
        expect(runtimeConfigFrom({ mockAuth: false })).toEqual({ mockAuth: false });
        // A value that is only truthy (e.g. the raw env string) is not mock mode.
        expect(runtimeConfigFrom({ mockAuth: "true" as unknown as boolean })).toEqual({ mockAuth: false });
    });

    it("reads the values the server inlined in the page", () => {
        window.__APP_CONFIG__ = { mockAuth: true };
        expect(browserRuntimeConfig()).toEqual({ mockAuth: true });
    });

    it("falls back to the defaults when the page has no inlined config", () => {
        expect(browserRuntimeConfig()).toEqual(DEFAULT_RUNTIME_CONFIG);
    });

    it("gives components the provided value, and the defaults without a provider", () => {
        const { unmount } = render(
            <RuntimeConfigProvider value={{ mockAuth: true }}>
                <ShowMock />
            </RuntimeConfigProvider>
        );
        expect(screen.getByText("mock: true")).toBeInTheDocument();
        unmount();

        render(<ShowMock />);
        expect(screen.getByText("mock: false")).toBeInTheDocument();
    });
});
