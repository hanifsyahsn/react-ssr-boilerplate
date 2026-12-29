import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import {
    computeBuildId,
    liveReloadClientScript,
    registerLiveReloadEndpoint,
    resolveLiveReloadMode,
    type LiveReloadMode,
} from "./liveReload";

describe("resolveLiveReloadMode (LIVE_RELOAD env var)", () => {
    it("defaults to auto in development and prompt in production", () => {
        expect(resolveLiveReloadMode(undefined, true)).toEqual({ mode: "auto" });
        expect(resolveLiveReloadMode(undefined, false)).toEqual({ mode: "prompt" });
        expect(resolveLiveReloadMode("", false)).toEqual({ mode: "prompt" });
    });

    it.each(["auto", "prompt", "off", "OFF", "Prompt"])("accepts %s (case-insensitive)", (raw) => {
        expect(resolveLiveReloadMode(raw, true)).toEqual({ mode: raw.toLowerCase() });
    });

    it("falls back to the environment default with a warning for an unknown value", () => {
        const result = resolveLiveReloadMode("sometimes", false);
        expect(result.mode).toBe("prompt");
        expect(result.warning).toBe('Unknown LIVE_RELOAD="sometimes", falling back to "prompt" (use auto | prompt | off)');
    });
});

describe("computeBuildId", () => {
    let dir: string;
    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "buildid-"));
    });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    const write = (name: string, content: string) => {
        const file = path.join(dir, name);
        fs.writeFileSync(file, content);
        return file;
    };

    it("is a 12-character hex id that stays the same for the same build", () => {
        const files = [write("a.js", "one"), write("b.css", "two")];
        const id = computeBuildId(files);
        expect(id).toMatch(/^[0-9a-f]{12}$/);
        expect(computeBuildId(files)).toBe(id);
    });

    it("changes when any bundle's content changes (a rebuild or deploy)", () => {
        const files = [write("a.js", "one"), write("b.css", "two")];
        const before = computeBuildId(files);
        write("b.css", "two-changed");
        expect(computeBuildId(files)).not.toBe(before);
    });

    it("does not crash when a bundle is missing (e.g. before the first build)", () => {
        expect(computeBuildId([path.join(dir, "missing.js")])).toMatch(/^[0-9a-f]{12}$/);
    });
});

// Runs the inline <script> in jsdom with a fake EventSource, timer and reload.
class FakeEventSource {
    static CLOSED = 2;
    static instances: FakeEventSource[] = [];
    readyState = 1;
    onmessage: ((e: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(public url: string) {
        FakeEventSource.instances.push(this);
    }
    close() {
        this.readyState = FakeEventSource.CLOSED;
    }
    emit(data: string) {
        this.onmessage?.({ data });
    }
}

function runScript(mode: LiveReloadMode, isDev = true) {
    const body = liveReloadClientScript(mode, isDev, "build-1"); // the page comes from build-1
    const reload = vi.fn();
    const setTimeoutFake = vi.fn(() => 7);
    const clearTimeoutFake = vi.fn();
    const page = new EventTarget(); // its own window, so earlier scripts don't hear this page's events
    FakeEventSource.instances = [];
    new Function("window", "location", "EventSource", "setTimeout", "clearTimeout", body)(
        page,
        { reload },
        FakeEventSource,
        setTimeoutFake,
        clearTimeoutFake
    );
    const latest = () => FakeEventSource.instances[FakeEventSource.instances.length - 1];
    const leave = () => page.dispatchEvent(new Event("pagehide"));
    const show = (persisted: boolean) => page.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
    return { reload, setTimeoutFake, clearTimeoutFake, latest, leave, show };
}

const banner = () => document.getElementById("__livereload-prompt");

describe("live reload client script", () => {
    afterEach(() => banner()?.remove());

    it("is empty when live reload is off", () => {
        expect(liveReloadClientScript("off", true, "build-1")).toBe("");
    });

    it("connects to /__livereload on page load", () => {
        const { latest } = runScript("auto");
        expect(latest().url).toBe("/__livereload");
    });

    it("does nothing while the server says the build this page comes from", () => {
        const { reload, latest } = runScript("auto");
        latest().emit("build-1");
        latest().emit("build-1");
        expect(reload).not.toHaveBeenCalled();
        expect(banner()).toBeNull();
    });

    it("auto mode: reloads the page when the server reports a new build", () => {
        const { reload, latest } = runScript("auto");
        latest().emit("build-1");
        latest().emit("build-2");
        expect(reload).toHaveBeenCalledTimes(1);
        expect(banner()).toBeNull();
    });

    it("prompt mode: shows a 'new version' banner instead of reloading", () => {
        const { reload, latest } = runScript("prompt");
        latest().emit("build-1");
        latest().emit("build-2");
        expect(reload).not.toHaveBeenCalled();
        expect(banner()).toHaveAttribute("role", "alert");
        expect(banner()).toHaveTextContent("A new version is available.");
    });

    it.each([["auto", 1, false], ["prompt", 0, true]] as const)("%s mode: notices a new version that arrived before the page's first message", (mode, reloads, hasBanner) => {
        const { reload, latest } = runScript(mode);
        latest().emit("build-2");
        expect(reload).toHaveBeenCalledTimes(reloads);
        expect(banner() !== null).toBe(hasBanner);
    });

    it("prompt mode: shows only one banner for several new builds", () => {
        const { latest } = runScript("prompt");
        latest().emit("build-1");
        latest().emit("build-2");
        latest().emit("build-3");
        expect(document.querySelectorAll("#__livereload-prompt")).toHaveLength(1);
    });

    it("prompt mode: Refresh reloads the page", () => {
        const { reload, latest } = runScript("prompt");
        latest().emit("build-1");
        latest().emit("build-2");
        (banner()!.querySelector('[data-act="reload"]') as HTMLElement).click();
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it("prompt mode: Later dismisses the banner without reloading", () => {
        const { reload, latest } = runScript("prompt");
        latest().emit("build-1");
        latest().emit("build-2");
        (banner()!.querySelector('[data-act="dismiss"]') as HTMLElement).click();
        expect(banner()).toBeNull();
        expect(reload).not.toHaveBeenCalled();
    });

    it("prompt mode: clicking the banner text does nothing", () => {
        const { reload, latest } = runScript("prompt");
        latest().emit("build-1");
        latest().emit("build-2");
        (banner()!.querySelector("span") as HTMLElement).click();
        expect(banner()).not.toBeNull();
        expect(reload).not.toHaveBeenCalled();
    });

    it.each([
        [true, 1000],
        [false, 10000],
    ])("reconnects after the connection is closed (dev=%s waits %ims)", (isDev, wait) => {
        const { setTimeoutFake, latest } = runScript("auto", isDev);
        const es = latest();
        es.readyState = FakeEventSource.CLOSED;
        es.onerror!();
        expect(setTimeoutFake).toHaveBeenCalledWith(expect.any(Function), wait);

        (setTimeoutFake.mock.calls as unknown as [() => void][])[0][0]();
        expect(FakeEventSource.instances).toHaveLength(2);
    });

    it("lets the browser retry by itself on a transient error (connection not closed)", () => {
        const { setTimeoutFake, latest } = runScript("auto");
        latest().onerror!();
        expect(setTimeoutFake).not.toHaveBeenCalled();
    });

    it("closes the connection when the page is left, so a page kept for the back button doesn't hold one", () => {
        const { latest, leave } = runScript("prompt");
        expect(latest().readyState).toBe(1);
        leave();
        expect(latest().readyState).toBe(FakeEventSource.CLOSED);
        expect(FakeEventSource.instances).toHaveLength(1);
    });

    it("connects again when the back button brings the page back, and still notices a build deployed meanwhile", () => {
        const { latest, leave, show } = runScript("prompt");
        latest().emit("build-1");
        leave();
        show(true);
        expect(FakeEventSource.instances).toHaveLength(2);
        latest().emit("build-2");
        expect(banner()).toHaveTextContent("A new version is available.");
    });

    it("keeps one connection on a normal page load (pageshow without the back button)", () => {
        const { show } = runScript("prompt");
        show(false);
        expect(FakeEventSource.instances).toHaveLength(1);
    });

    it("drops a waiting reconnect when the page is left, so coming back gives one connection, not two", () => {
        const { clearTimeoutFake, latest, leave } = runScript("prompt");
        latest().readyState = FakeEventSource.CLOSED;
        latest().onerror!();
        leave();
        expect(clearTimeoutFake).toHaveBeenCalledWith(7);
    });
});

describe("/__livereload endpoint", () => {
    function connect(isDev: boolean) {
        let handler!: (req: any, res: any) => void;
        const app = { get: (_path: string, h: typeof handler) => (handler = h) } as any;
        registerLiveReloadEndpoint(app, "build-xyz", isDev);

        const req = new EventEmitter();
        const res = { set: vi.fn(), flushHeaders: vi.fn(), write: vi.fn() };
        handler(req, res);
        return { req, res };
    }

    afterEach(() => vi.useRealTimers());

    it("tells the browser to reconnect after 500ms in dev and 5s in production", () => {
        expect(connect(true).res.write).toHaveBeenCalledWith("retry: 500\ndata: build-xyz\n\n");
        expect(connect(false).res.write).toHaveBeenCalledWith("retry: 5000\ndata: build-xyz\n\n");
    });

    it("disables proxy buffering so the event reaches the browser immediately", () => {
        const { res } = connect(true);
        expect(res.set).toHaveBeenCalledWith(expect.objectContaining({ "X-Accel-Buffering": "no" }));
        expect(res.flushHeaders).toHaveBeenCalled();
    });

    it("sends a keep-alive ping every 30 seconds until the browser disconnects", () => {
        vi.useFakeTimers();
        const { req, res } = connect(true);
        res.write.mockClear();

        vi.advanceTimersByTime(30000);
        expect(res.write).toHaveBeenCalledWith(": ping\n\n");
        expect(res.write).toHaveBeenCalledTimes(1);

        req.emit("close");
        vi.advanceTimersByTime(60000);
        expect(res.write).toHaveBeenCalledTimes(1);
    });
});
