import { describe, expect, it } from "vitest";
import api from "../service/api";
import { setupMswServer } from "./mswServer";

setupMswServer();

// The guard itself: MSW renamed its option in version 3, and with the old name every forgotten request went out silently.
describe("tests never reach the real network", () => {
    it.each([
        ["the API client", () => api.get("/not-described-by-any-handler")],
        ["fetch", () => fetch("http://127.0.0.1:4999/not-described-by-any-handler")],
    ])("a request of %s that no handler describes fails, and says which one", async (_who, send) => {
        const said: unknown[] = [];
        const { error } = console;
        console.error = (...args: unknown[]) => said.push(...args);
        try {
            await expect(send()).rejects.toThrow();
        } finally {
            console.error = error;
        }
        expect(said.join(" ")).toContain("not-described-by-any-handler");
    });
});
