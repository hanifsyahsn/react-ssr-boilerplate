// @vitest-environment node
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { preloadedState, testApp } from "../../test/testApp";

describe("the About page from the server", () => {
    it.each(["/about", "/%61bout"])("has its data in the first HTML of %s", async (url) => {
        const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ title: "SSR todo" }) }));
        vi.stubGlobal("fetch", fetchMock);
        const res = await request(testApp()).get(url);
        expect(res.status).toBe(200);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(res.text).toContain("<title>About · ");
        expect(res.text).toContain('<meta name="description" content="SSR todo" />');
        expect(res.text).toContain("<p>SSR todo</p>");
        expect(preloadedState(res.text).data.pageData).toEqual({ about: { title: "SSR todo" } });
    });
});
