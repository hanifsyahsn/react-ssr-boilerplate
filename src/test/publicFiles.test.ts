// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import webpack from "webpack";
import { SITE_DESCRIPTION } from "../pageTitle";
import { TEST_CLIENT_ASSETS, testApp } from "./testApp";

// What the page's head and the manifest name must be there, or a browser asks the server for a page called /favicon.ico.
const PUBLIC = path.resolve(__dirname, "../../public");
const { PublicFilesPlugin } = createRequire(import.meta.url)("../../webpack.public.js");

interface Icon {
    src: string;
    sizes: string;
    type: string;
    purpose?: string;
}
const manifest = JSON.parse(readFileSync(path.join(PUBLIC, "manifest.webmanifest"), "utf8")) as Record<
    string,
    string
> & { icons: Icon[] };

/** Width and height from a PNG file's header. */
const pngSize = (name: string) => {
    const file = readFileSync(path.join(PUBLIC, name));
    expect(file.subarray(1, 4).toString()).toBe("PNG");
    return `${file.readUInt32BE(16)}x${file.readUInt32BE(20)}`;
};

describe("icons and the web app manifest", () => {
    it("every icon and the manifest in the page's head are files in public/", async () => {
        const { text } = await request(testApp()).get("/");
        const links = [...text.matchAll(/<link rel="(?:icon|apple-touch-icon|manifest)" href="\/([^"]+)"/g)].map(
            ([, name]) => name
        );
        expect(links).toEqual(["favicon.ico", "favicon.svg", "apple-touch-icon.png", "manifest.webmanifest"]);
        for (const name of links) expect(existsSync(path.join(PUBLIC, name)), name).toBe(true);
    });

    it("the manifest makes the app installable: a name, its own window, icons in the sizes it says", () => {
        expect(manifest).toMatchObject({ id: "/", start_url: "/", scope: "/", display: "standalone" });
        expect(manifest.short_name.length).toBeLessThanOrEqual(12); // a home screen cuts longer names
        for (const { src, sizes, type } of manifest.icons) {
            expect(type).toBe("image/png");
            expect(pngSize(src), src).toBe(sizes);
        }
        const sizesFor = (purpose?: string) =>
            manifest.icons.filter((icon) => icon.purpose === purpose).map((icon) => icon.sizes);
        expect(sizesFor()).toEqual(["192x192", "512x512"]);
        expect(sizesFor("maskable")).toEqual(["512x512"]); // Android cuts this one into its own shape
        expect(pngSize("apple-touch-icon.png")).toBe("180x180");
    });

    it("the installed app has the name and the description of the page", async () => {
        const { text } = await request(testApp()).get("/");
        expect(text).toContain(`<title>${manifest.name}</title>`);
        expect(manifest.description).toBe(SITE_DESCRIPTION);
        expect(text).toMatch(/<meta name="description" content="[^"]+" \/>/);
    });
});

describe("public/ in the client build", () => {
    const folder = mkdtempSync(path.join(tmpdir(), "public-files-"));
    afterAll(() => rmSync(folder, { recursive: true, force: true }));
    const entry = path.join(__dirname, "fixtures/client/_app/bundle.test1234.js");
    const build = (source: string) =>
        new Promise<void>((done, failed) => {
            webpack(
                { mode: "none", entry, output: { path: folder }, plugins: [new PublicFilesPlugin(source)] },
                (error, stats) =>
                    error || stats?.hasErrors() ? failed(error ?? new Error(stats?.toString("errors-only"))) : done()
            );
        });
    beforeAll(() => build(PUBLIC));

    it("holds every file unchanged under its own name", () => {
        const names = readdirSync(PUBLIC).filter((name) => !name.startsWith("."));
        expect(names).toContain("icon-maskable-512.png");
        for (const name of names) {
            expect(readFileSync(path.join(folder, name)).equals(readFileSync(path.join(PUBLIC, name))), name).toBe(
                true
            );
        }
    });

    it("leaves hidden files out, and refuses a folder by its name", async () => {
        const source = mkdtempSync(path.join(tmpdir(), "public-source-"));
        try {
            writeFileSync(path.join(source, ".env"), "SECRET=1");
            writeFileSync(path.join(source, "robots.txt"), "User-agent: *");
            await build(source);
            expect(existsSync(path.join(folder, "robots.txt"))).toBe(true);
            expect(existsSync(path.join(folder, ".env"))).toBe(false);
            mkdirSync(path.join(source, "images"));
            await expect(build(source)).rejects.toThrow("public/images");
        } finally {
            rmSync(source, { recursive: true, force: true });
        }
    });

    it("an index.html among the files doesn't take the place of the home page", async () => {
        writeFileSync(path.join(folder, "index.html"), "not the app");
        const { text } = await request(testApp({ clientDir: folder, clientAssets: TEST_CLIENT_ASSETS })).get("/");
        expect(text).toContain('<div id="root">');
    });

    it.each([
        ["/favicon.ico", /^image\/(x-icon|vnd\.microsoft\.icon)/],
        ["/favicon.svg", /^image\/svg\+xml/],
        ["/apple-touch-icon.png", /^image\/png/],
        ["/manifest.webmanifest", /^application\/manifest\+json/],
    ])(
        "%s is served as what it is, also with an expired session, and checked for a newer one each time",
        async (url, type) => {
            const app = testApp({ clientDir: folder, clientAssets: TEST_CLIENT_ASSETS });
            const res = await request(app)
                .get(url)
                .set("Accept", "text/html")
                .set("Cookie", "app-access-token=expired");
            expect(res.status).toBe(200);
            expect(res.headers["content-type"]).toMatch(type);
            expect(res.headers["cache-control"]).toBe("public, max-age=0");
            expect(res.headers.etag).toBeTruthy();
        }
    );
});
