import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { fireEvent, within } from "@testing-library/dom";
import { MINIMUM_VERSION } from "../minimumVersion";
import { APP_VERSION } from "../version";
import {
    computeBuildId,
    isOlder,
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
        expect(result.warning).toBe(
            'Unknown LIVE_RELOAD="sometimes", falling back to "prompt" (use auto | prompt | off)'
        );
    });
});

describe("isOlder: which versions a minimum stops", () => {
    it.each([
        ["1.0.9", "1.0.10"],
        ["1.9.9", "1.10.0"],
        ["1.9.9", "2.0.0"],
    ])("%s is older than %s", (version, minimum) => {
        expect(isOlder(version, minimum)).toBe(true);
        expect(isOlder(minimum, version)).toBe(false);
    });

    it("a version is not older than itself", () => {
        expect(isOlder("1.2.3", "1.2.3")).toBe(false);
    });

    it.each([undefined, "", "abc", "1.2", ["0.0.1", "0.0.2"], { a: "0.0.1" }, Object.create(null)])(
        "stops nobody over what isn't a version: %j",
        (version) => {
            expect(isOlder(version, "9.9.9")).toBe(false);
        }
    );
});

describe("MINIMUM_VERSION", () => {
    it("is a version, and not above the app's own: a tab that has refreshed may go on", () => {
        expect(MINIMUM_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
        expect(isOlder(APP_VERSION, MINIMUM_VERSION)).toBe(false);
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

function runScript(mode: LiveReloadMode) {
    const body = liveReloadClientScript(mode, true, "build-1", "1.1.0"); // the page comes from build-1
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
    return { page, reload, setTimeoutFake, clearTimeoutFake, latest, leave, show };
}

const banner = () => document.getElementById("__livereload-prompt");
const mustRefresh = () => document.getElementById("__livereload-required");

describe("live reload client script in development: a stream", () => {
    afterEach(() => banner()?.remove());

    it("is empty when live reload is off", () => {
        expect(liveReloadClientScript("off", true, "build-1", "1.1.0")).toBe("");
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

    it.each([
        ["auto", 1, false],
        ["prompt", 0, true],
    ] as const)(
        "%s mode: notices a new version that arrived before the page's first message",
        (mode, reloads, hasBanner) => {
            const { reload, latest } = runScript(mode);
            latest().emit("build-2");
            expect(reload).toHaveBeenCalledTimes(reloads);
            expect(banner() !== null).toBe(hasBanner);
        }
    );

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
        (banner()!.firstElementChild as HTMLElement).click();
        expect(banner()).not.toBeNull();
        expect(reload).not.toHaveBeenCalled();
    });

    describe("a build the tab can take over by itself (npm run dev)", () => {
        /** The answer of src/client/hotUpdate.ts, given when the test wants it. */
        function hotTab(mode: LiveReloadMode = "auto") {
            const tab = runScript(mode);
            const answers: ((done: boolean) => void)[] = [];
            const hotUpdate = vi.fn((_build: string, _css: string) => new Promise((resolve) => answers.push(resolve)));
            Object.assign(tab.page, { __hotUpdate: hotUpdate });
            const answer = async (done: boolean) => {
                answers.shift()?.(done);
                await Promise.resolve();
                await Promise.resolve();
            };
            return { ...tab, hotUpdate, answer };
        }

        it("isn't loaded again once the change is taken over, and is that build from then on", async () => {
            const { reload, latest, hotUpdate, answer } = hotTab();
            latest().emit("build-2 hash-2 /_app/styles.2.css");
            expect(hotUpdate).toHaveBeenCalledExactlyOnceWith("hash-2", "/_app/styles.2.css");
            await answer(true);
            latest().emit("build-2 hash-2 /_app/styles.2.css"); // the stream connects again
            expect(hotUpdate).toHaveBeenCalledOnce();
            latest().emit("build-1 hash-1 /_app/styles.1.css"); // the change undone: news for this tab
            expect(hotUpdate).toHaveBeenCalledTimes(2);
            expect(reload).not.toHaveBeenCalled();
        });

        it("takes an undo that comes while the change is still being taken over", async () => {
            const { latest, hotUpdate, answer } = hotTab();
            latest().emit("build-2 hash-2 /_app/styles.2.css");
            latest().emit("build-1 hash-1 /_app/styles.1.css"); // this tab still says it is build-1
            expect(hotUpdate).toHaveBeenLastCalledWith("hash-1", "/_app/styles.1.css");
            await answer(true);
            await answer(true);
            expect(hotUpdate).toHaveBeenCalledTimes(2);
        });

        it("loads the page again when it can't be taken over", async () => {
            const { reload, latest, answer } = hotTab();
            latest().emit("build-2 hash-2 /_app/styles.2.css");
            expect(reload).not.toHaveBeenCalled();
            await answer(false);
            expect(reload).toHaveBeenCalledOnce();
        });

        it("loads the page again when the app hasn't started yet, or the server wasn't started by npm run dev", () => {
            const early = runScript("auto");
            early.latest().emit("build-2 hash-2 /_app/styles.2.css");
            expect(early.reload).toHaveBeenCalledOnce();
            const { reload, latest, hotUpdate } = hotTab();
            latest().emit("build-2");
            expect(reload).toHaveBeenCalledOnce();
            expect(hotUpdate).not.toHaveBeenCalled();
        });

        it("prompt mode: still asks first", () => {
            const { latest, hotUpdate } = hotTab("prompt");
            latest().emit("build-2 hash-2 /_app/styles.2.css");
            expect(hotUpdate).not.toHaveBeenCalled();
            expect(banner()).not.toBeNull();
        });
    });

    it("connects again a second after the connection is closed", () => {
        const { setTimeoutFake, latest } = runScript("auto");
        const es = latest();
        es.readyState = FakeEventSource.CLOSED;
        es.onerror!();
        expect(setTimeoutFake).toHaveBeenCalledWith(expect.any(Function), 1000);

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

describe("live reload client script in production: a question now and then", () => {
    const MINUTE = 60_000;
    let visibility: DocumentVisibilityState;
    let stop = () => {};

    beforeEach(() => {
        vi.useFakeTimers();
        visibility = "visible";
        vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    });
    afterEach(() => {
        stop();
        banner()?.remove();
        mustRefresh()?.remove();
        document.body.removeAttribute("inert");
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    function runInProduction(mode: LiveReloadMode = "prompt") {
        const server = {
            build: "build-1",
            required: false,
            answer: () =>
                Promise.resolve(
                    new Response(`${server.required ? ": refresh required\n" : ""}retry: 1\ndata: ${server.build}\n\n`)
                ),
        };
        const ask = vi.fn((_url: string, _init: RequestInit) => server.answer());
        const reload = vi.fn();
        const page = new EventTarget();
        const added = [document, window].map((target) => ({ target, listen: vi.spyOn(target, "addEventListener") }));
        FakeEventSource.instances = [];
        new Function(
            "window",
            "location",
            "EventSource",
            "fetch",
            liveReloadClientScript(mode, false, "build-1", "1.1.0")
        )(page, { reload }, FakeEventSource, ask);
        stop = () => {
            for (const { target, listen } of added) {
                for (const [type, listener, options] of listen.mock.calls) {
                    target.removeEventListener(type, listener, options);
                }
            }
        };
        const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
        const show = async (state: DocumentVisibilityState) => {
            visibility = state;
            document.dispatchEvent(new Event("visibilitychange"));
            await pass(0);
        };
        const backButton = async () => {
            page.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
            await pass(0);
        };
        return { server, ask, reload, pass, show, backButton };
    }

    it("holds no connection open and asks nothing when the page has just loaded", async () => {
        const { ask, pass } = runInProduction();
        await pass(4 * MINUTE);
        expect(FakeEventSource.instances).toHaveLength(0);
        expect(ask).not.toHaveBeenCalled();
    });

    it("asks every 5 minutes, past every cache, and shows the banner once a new version is there", async () => {
        const { server, ask, pass } = runInProduction();
        await pass(5 * MINUTE);
        expect(ask).toHaveBeenCalledExactlyOnceWith("/__livereload?v=1.1.0", { cache: "no-store" });
        expect(banner()).toBeNull();
        server.build = "build-2";
        await pass(5 * MINUTE);
        expect(ask).toHaveBeenCalledTimes(2);
        expect(banner()).toHaveTextContent("A new version is available.");
    });

    it("asks at once when the visitor comes back to the tab, and never while it is hidden", async () => {
        const { server, ask, pass, show } = runInProduction();
        await show("hidden");
        server.build = "build-2";
        await pass(60 * MINUTE);
        expect(ask).not.toHaveBeenCalled();
        await show("visible");
        expect(ask).toHaveBeenCalledOnce();
        expect(banner()).not.toBeNull();
    });

    it("asks at most once a minute, however often the visitor changes tabs", async () => {
        const { ask, pass, show } = runInProduction();
        await pass(MINUTE);
        for (let i = 0; i < 10; i++) {
            await show("hidden");
            await show("visible");
        }
        expect(ask).toHaveBeenCalledOnce();
    });

    it("asks when the back button brings the page back", async () => {
        const { server, pass, backButton } = runInProduction();
        await pass(MINUTE);
        server.build = "build-2";
        await backButton();
        expect(banner()).not.toBeNull();
    });

    it("says nothing about a version the visitor put off with Later, only about the next one", async () => {
        const { server, pass } = runInProduction();
        server.build = "build-2";
        await pass(5 * MINUTE);
        (banner()!.querySelector('[data-act="dismiss"]') as HTMLElement).click();
        await pass(5 * MINUTE);
        expect(banner()).toBeNull();
        server.build = "build-3";
        await pass(5 * MINUTE);
        expect(banner()).not.toBeNull();
    });

    it("says nothing when the version this page has comes back, nor again about the one put off (rollback, two instances)", async () => {
        const { server, pass } = runInProduction();
        server.build = "build-2";
        await pass(5 * MINUTE);
        (banner()!.querySelector('[data-act="dismiss"]') as HTMLElement).click();
        for (const build of ["build-1", "build-2", "build-1"]) {
            server.build = build;
            await pass(5 * MINUTE);
            expect(banner(), build).toBeNull();
        }
    });

    describe("a version that may not go on", () => {
        async function stopped(mode?: LiveReloadMode) {
            const page = runInProduction(mode);
            Object.assign(page.server, { build: "build-2", required: true });
            await page.pass(5 * MINUTE);
            return page;
        }

        it("gets a dialog with nothing but Refresh, which has the focus and reloads the page", async () => {
            const { reload } = await stopped();
            const dialog = within(document.documentElement).getByRole("alertdialog", {
                name: "Please refresh to continue",
            });
            expect(dialog).toHaveAccessibleDescription(/Anything you haven't saved here will be lost\./);
            const button = within(dialog).getByRole("button");
            expect(button).toHaveTextContent("Refresh");
            expect(button).toHaveFocus();
            expect(reload).not.toHaveBeenCalled(); // never by itself: the visitor may be typing
            button.click();
            expect(reload).toHaveBeenCalledOnce();
        });

        it("has the whole page out of reach, and stands outside it, so that a dialog of the page can't disable it", async () => {
            await stopped();
            expect(document.body).toHaveAttribute("inert");
            expect(document.body).not.toContainElement(mustRefresh());
        });

        it("keeps Tab on the button in a browser without inert, and leaves the other keys alone", async () => {
            await stopped();
            const button = within(mustRefresh()!).getByRole("button");
            button.blur();
            expect(fireEvent.keyDown(document.body, { key: "a" })).toBe(true);
            expect(button).not.toHaveFocus();
            expect(fireEvent.keyDown(document.body, { key: "Tab" })).toBe(false);
            expect(button).toHaveFocus();
        });

        it("hears a click on Refresh and the keys before the page, whose open menu or dialog would take them", async () => {
            const pageHears = vi.fn((event: Event) => event.stopImmediatePropagation());
            for (const type of ["click", "keydown"]) document.addEventListener(type, pageHears, true);
            const { reload } = await stopped();
            const button = within(mustRefresh()!).getByRole("button");
            fireEvent.keyDown(button, { key: "Escape" });
            expect(pageHears).not.toHaveBeenCalled();
            fireEvent.click(mustRefresh()!);
            expect(reload).not.toHaveBeenCalled();
            fireEvent.click(button);
            expect(reload).toHaveBeenCalledOnce();
            for (const type of ["click", "keydown"]) document.removeEventListener(type, pageHears, true);
        });

        it.each([
            ["still there", () => {}],
            ["put off with Later", () => (banner()!.querySelector('[data-act="dismiss"]') as HTMLElement).click()],
        ])("gets it in place of the banner of an earlier version, %s", async (_case, act) => {
            const { server, pass } = runInProduction();
            server.build = "build-2";
            await pass(5 * MINUTE);
            act();
            server.required = true;
            await pass(5 * MINUTE);
            expect(banner()).toBeNull();
            expect(mustRefresh()).not.toBeNull();
        });

        it("asks no more: that one dialog stays, whatever is released after it", async () => {
            const { server, ask, pass, show, backButton } = await stopped();
            server.build = "build-3";
            await pass(10 * MINUTE);
            await show("visible");
            await backButton();
            expect(ask).toHaveBeenCalledOnce();
            expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(1);
        });

        it("gets no second dialog, nor the banner, from an answer that was late", async () => {
            const { server, pass, show } = runInProduction();
            const answers: ((text: string) => void)[] = [];
            server.answer = () =>
                new Promise((resolve) => {
                    answers.push((text) => resolve(new Response(text)));
                });
            for (let i = 0; i < 3; i++) {
                await pass(MINUTE);
                await show("visible");
            }
            expect(answers).toHaveLength(3);
            answers[0](": refresh required\ndata: build-2\n\n");
            answers[1](": refresh required\ndata: build-2\n\n");
            answers[2]("data: build-3\n\n");
            await pass(0);
            expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(1);
            expect(banner()).toBeNull();
        });

        it("isn't stopped by a wrong setting when it is the newest itself", async () => {
            const { server, pass } = runInProduction();
            server.required = true;
            await pass(5 * MINUTE);
            expect(mustRefresh()).toBeNull();
        });

        it("auto mode: reloads as always, without a dialog", async () => {
            const { reload } = await stopped("auto");
            expect(reload).toHaveBeenCalledOnce();
            expect(mustRefresh()).toBeNull();
        });
    });

    it("auto mode: reloads the page", async () => {
        const { server, reload, pass } = runInProduction("auto");
        server.build = "build-2";
        await pass(5 * MINUTE);
        expect(reload).toHaveBeenCalledOnce();
        expect(banner()).toBeNull();
    });

    it.each([
        ["offline", () => Promise.reject(new TypeError("Failed to fetch"))],
        [
            "nginx's page while the server starts again",
            () => Promise.resolve(new Response("data: build-9", { status: 502 })),
        ],
        ["something else entirely", () => Promise.resolve(new Response("<h1>Welcome</h1>"))],
    ])("takes no answer for a new version (%s) and asks again later", async (_case, answer) => {
        const { server, pass } = runInProduction();
        const real = server.answer;
        server.answer = answer;
        await pass(5 * MINUTE);
        expect(banner()).toBeNull();
        server.answer = real;
        server.build = "build-2";
        await pass(5 * MINUTE);
        expect(banner()).not.toBeNull();
    });
});

describe("/__livereload endpoint in development", () => {
    function connect() {
        let handler!: (req: any, res: any) => void;
        const app = { get: (_path: string, h: typeof handler) => (handler = h) } as any;
        registerLiveReloadEndpoint(app, { buildId: "build-xyz", isDev: true, minimum: "0.0.0" });

        const req = new EventEmitter();
        const res = { set: vi.fn(), flushHeaders: vi.fn(), write: vi.fn() };
        handler(req, res);
        return { req, res };
    }

    afterEach(() => vi.useRealTimers());

    it("tells the browser to reconnect after half a second", () => {
        expect(connect().res.write).toHaveBeenCalledWith("retry: 500\ndata: build-xyz\n\n");
    });

    it("disables proxy buffering so the event reaches the browser immediately", () => {
        const { res } = connect();
        expect(res.set).toHaveBeenCalledWith(expect.objectContaining({ "X-Accel-Buffering": "no" }));
        expect(res.flushHeaders).toHaveBeenCalled();
    });

    it("sends a keep-alive ping every 30 seconds until the browser disconnects", () => {
        vi.useFakeTimers();
        const { req, res } = connect();
        res.write.mockClear();

        vi.advanceTimersByTime(30000);
        expect(res.write).toHaveBeenCalledWith(": ping\n\n");
        expect(res.write).toHaveBeenCalledTimes(1);

        req.emit("close");
        vi.advanceTimersByTime(60000);
        expect(res.write).toHaveBeenCalledTimes(1);
    });
});
