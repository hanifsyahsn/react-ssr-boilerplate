// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testApp } from "../test/testApp";

const require = createRequire(import.meta.url);
const { compressedCopies } = require("../../webpack.precompress.js") as {
    compressedCopies: (name: string, content: Buffer) => [string, Buffer][];
};

const BUNDLE = `console.log("bundle");${"/* the same words again */".repeat(200)}`;
const STYLES = ".a { color: red; }\n".repeat(200);

describe("compressed JS and CSS", () => {
    let clientDir: string;

    beforeAll(() => {
        clientDir = mkdtempSync(path.join(os.tmpdir(), "precompressed-"));
        mkdirSync(path.join(clientDir, "_app"));
        const write = (name: string, content: string | Buffer) => writeFileSync(path.join(clientDir, name), content);
        for (const [name, content] of [
            ["_app/bundle.1.js", BUNDLE],
            ["_app/styles.1.css", STYLES],
        ] as const) {
            write(name, content);
            for (const [extension, copy] of compressedCopies(name, Buffer.from(content)))
                write(`${name}${extension}`, copy);
        }
        write("_app/plain.1.js", BUNDLE); // a development build: no copies
        write("sw.js", BUNDLE);
    });
    afterAll(() => rmSync(clientDir, { recursive: true, force: true }));

    const get = (url: string, accept: string) =>
        request(testApp({ clientDir })).get(url).set("Accept-Encoding", accept);

    it.each([
        ["Brotli to a browser that offers it, even when it names gzip first", "gzip, deflate, br, zstd", "br"],
        ["gzip to a browser without Brotli", "gzip, deflate", "gzip"],
        ["gzip when Brotli is refused", "br;q=0, gzip", "gzip"],
    ])("sends %s", async (_case, accept, encoding) => {
        const res = await get("/_app/bundle.1.js", accept);
        expect(res.status).toBe(200);
        expect(res.headers["content-encoding"]).toBe(encoding);
        expect(Number(res.headers["content-length"])).toBeLessThan(BUNDLE.length / 2);
        expect(res.text).toBe(BUNDLE); // unpacked by the client, the same file
    });

    it("keeps the file's own type and its one-year cache on the compressed answer", async () => {
        const js = await get("/_app/bundle.1.js", "br");
        const css = await get("/_app/styles.1.css", "br");
        expect(js.headers["content-type"]).toBe("text/javascript; charset=utf-8");
        expect(css.headers["content-type"]).toBe("text/css; charset=utf-8");
        for (const res of [js, css]) {
            expect(res.headers["content-encoding"]).toBe("br");
            expect(res.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
            expect(res.headers["x-content-type-options"]).toBe("nosniff");
        }
    });

    it("answers 304 for a compressed copy the browser already has, and HEAD with the same headers as GET", async () => {
        const first = await get("/_app/bundle.1.js", "br");
        const again = await get("/_app/bundle.1.js", "br").set("If-None-Match", String(first.headers.etag));
        const head = await request(testApp({ clientDir })).head("/_app/bundle.1.js").set("Accept-Encoding", "br");
        expect(again.status).toBe(304);
        expect(head.status).toBe(200);
        expect(head.headers["content-encoding"]).toBe("br");
        expect(head.headers["content-length"]).toBe(first.headers["content-length"]);
        // The plain file is another answer: its copy in a cache must not pass for the compressed one.
        expect((await get("/_app/bundle.1.js", "identity")).headers.etag).not.toBe(first.headers.etag);
    });

    it("sends the plain file to a client that accepts neither, and tells caches the answer depends on it", async () => {
        const plain = await get("/_app/bundle.1.js", "identity");
        expect(plain.headers["content-encoding"]).toBeUndefined();
        expect(plain.text).toBe(BUNDLE);
        expect(plain.headers.vary).toContain("Accept-Encoding");
        expect((await get("/_app/bundle.1.js", "br")).headers.vary).toContain("Accept-Encoding");
    });

    it("serves a build without compressed copies as it is", async () => {
        const res = await get("/_app/plain.1.js", "gzip, br");
        expect(res.status).toBe(200);
        expect(res.headers["content-encoding"]).toBeUndefined();
        expect(res.text).toBe(BUNDLE);
    });

    it("still answers a name the build doesn't have with the plain, uncached 404", async () => {
        const res = await get("/_app/bundle.gone.js", "gzip, br");
        expect(res.status).toBe(404);
        expect(res.headers["content-encoding"]).toBeUndefined();
        expect(res.headers["cache-control"]).toBe("no-store");
    });

    it("answers a readable 404 when a build replaced the files under a running server", async () => {
        const app = testApp({ clientDir });
        const copy = path.join(clientDir, "_app/gone.1.js.br");
        writeFileSync(copy, "x");
        const started = testApp({ clientDir });
        rmSync(copy);
        for (const server of [app, started]) {
            const res = await request(server).get("/_app/gone.1.js").set("Accept-Encoding", "br");
            expect(res.status).toBe(404);
            expect(res.headers["content-encoding"]).toBeUndefined();
            expect(res.text).toBe("Not found");
        }
    });

    it("never compresses a page (it mixes the visitor's data with text from the URL) or the service worker", async () => {
        const page = await get("/", "gzip, br");
        const worker = await get("/sw.js", "gzip, br");
        expect([page.status, worker.status]).toEqual([200, 200]);
        expect(page.headers["content-encoding"]).toBeUndefined();
        expect(worker.headers["content-encoding"]).toBeUndefined();
    });

    it("starts without a client folder instead of crashing", async () => {
        const res = await request(testApp({ clientDir: path.join(clientDir, "missing") })).get("/_app/bundle.1.js");
        expect(res.status).toBe(404);
    });
});

describe("the copies the build makes", () => {
    const content = Buffer.from(BUNDLE);

    it("are Brotli and gzip of the same content, both smaller", () => {
        const copies = Object.fromEntries(compressedCopies("_app/bundle.1.js", content));
        expect(Object.keys(copies)).toEqual([".br", ".gz"]);
        expect(zlib.brotliDecompressSync(copies[".br"]!).equals(content)).toBe(true);
        expect(zlib.gunzipSync(copies[".gz"]!).equals(content)).toBe(true);
        for (const copy of Object.values(copies)) expect(copy.length).toBeLessThan(content.length);
    });

    it.each(["sw.js", "_app/font.1.woff2", "_app/bundle.1.js.map", "_app/bundle.1.js.LICENSE.txt"])(
        "leave out %s",
        (name) => {
            expect(compressedCopies(name, content)).toEqual([]);
        }
    );

    it("leave out a file that compression would make larger", () => {
        expect(compressedCopies("_app/tiny.1.js", Buffer.from("a"))).toEqual([]);
    });
});
