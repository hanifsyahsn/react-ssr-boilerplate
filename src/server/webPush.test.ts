// @vitest-environment node
import { createRequire } from "node:module";
import path from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { VALID_ACCESS, testApp } from "../test/testApp";
import { MOCK_CURRENT_SESSION_ID, MOCK_PUSH_PUBLIC_KEY } from "./mockAuth";

// AD-41 on the server: the worker file, and the mock's three endpoints.

describe("GET /sw.js", () => {
    it("serves the service worker as a script the browser must check for a new version every time", async () => {
        const res = await request(testApp()).get("/sw.js");
        expect(res.status).toBe(200);
        expect(res.headers["content-type"]).toMatch(/javascript/);
        expect(res.headers["cache-control"]).toBe("no-cache");
        expect(res.text).toContain("fixture service worker");
    });

    it("is a plain uncached 404 when the build has none, never the page HTML", async () => {
        const res = await request(testApp({ clientDir: path.resolve(__dirname, "../test/fixtures/none") })).get(
            "/sw.js"
        );
        expect(res.status).toBe(404);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.text).toBe("Not found");
    });

    it("is built under exactly that name, while the page's bundle keeps its hashed one (AD-10)", () => {
        const config = createRequire(import.meta.url)("../../webpack.client.js");
        const nameOf = (name: string) => config.output.filename({ chunk: { name } });
        expect(Object.keys(config.entry).map(nameOf)).toEqual(["_app/bundle.[contenthash:8].js", "sw.js"]);
    });
});

describe("mock web push endpoints", () => {
    const JSON_API = "application/vnd.api+json";
    const keys = { endpoint: "https://push.example.com/1", p256dh: "k", auth: "a" };
    const save = (app: ReturnType<typeof testApp>, attributes: object) =>
        request(app)
            .post("/api/me/push-subscriptions")
            .set("Cookie", VALID_ACCESS)
            .set("Content-Type", JSON_API)
            .send(JSON.stringify({ data: { type: "push-subscriptions", attributes } }));
    const remove = (app: ReturnType<typeof testApp>, id: string) =>
        request(app).delete(`/api/me/push-subscriptions/${id}`).set("Cookie", VALID_ACCESS);

    it("gives a signed-in user the public key, a valid P-256 point", async () => {
        const res = await request(testApp()).get("/api/app-config").set("Cookie", VALID_ACCESS);
        expect(res.status).toBe(200);
        expect(res.headers["content-type"]).toContain(JSON_API);
        expect(res.body.data).toEqual({
            type: "app-configs",
            id: "current",
            attributes: { web_push_public_key: MOCK_PUSH_PUBLIC_KEY },
        });
        const point = Buffer.from(MOCK_PUSH_PUBLIC_KEY, "base64url");
        expect([point.length, point[0]]).toEqual([65, 4]);
    });

    it("answers a guest 401 unauthorized on each of them", async () => {
        const app = testApp();
        for (const res of [
            await request(app).get("/api/app-config"),
            await request(app).post("/api/me/push-subscriptions"),
            await request(app).delete("/api/me/push-subscriptions/1"),
        ]) {
            expect(res.status).toBe(401);
            expect(res.body.errors[0].code).toBe("unauthorized");
        }
    });

    it("saves a subscription without giving its keys back, and keeps its id when it is sent again", async () => {
        const app = testApp();
        const first = await save(app, keys);
        expect(first.status).toBe(201);
        expect(first.body.data).toMatchObject({ type: "push-subscriptions", attributes: { endpoint: keys.endpoint } });
        expect(first.body.data.attributes).not.toHaveProperty("auth");
        expect((await save(app, keys)).body.data.id).toBe(first.body.data.id);
        expect((await save(app, { ...keys, endpoint: "https://push.example.com/2" })).body.data.id).not.toBe(
            first.body.data.id
        );
    });

    it("refuses an incomplete subscription field by field", async () => {
        const res = await save(testApp(), { endpoint: "http://push.example.com" });
        expect(res.status).toBe(422);
        expect(res.body.errors.map((e: any) => e.source.pointer)).toEqual([
            "/data/attributes/endpoint",
            "/data/attributes/p256dh",
            "/data/attributes/auth",
        ]);
    });

    it("deletes a subscription once, and signing out (the nav or this device in the list) deletes them all", async () => {
        const app = testApp();
        const { id } = (await save(app, keys)).body.data;
        expect((await remove(app, id)).status).toBe(204);
        expect((await remove(app, id)).status).toBe(404);

        const again = (await save(app, keys)).body.data.id;
        await request(app).post("/api/auth/logout");
        expect((await remove(app, again)).status).toBe(404);

        const third = (await save(app, keys)).body.data.id;
        await request(app).delete(`/api/me/sessions/${MOCK_CURRENT_SESSION_ID}`).set("Cookie", VALID_ACCESS);
        expect((await remove(app, third)).status).toBe(404);
    });
});
