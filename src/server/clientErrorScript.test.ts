import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_ERROR_PATH, CLIENT_ERROR_SCRIPT, MAX_REPORTS_PER_PAGE } from "./clientErrors";

// AD-43, the browser half: the inline script, run the way a browser runs it.

describe("reporting an error from the page (AD-43)", () => {
    let bodies: Blob[];
    let listeners: [string, EventListener][];
    const sendBeacon = vi.fn((_url: string, body: Blob) => bodies.push(body) > 0);

    /** One page load: a fresh script with its own counters. */
    function loadPage() {
        const add = vi.spyOn(window, "addEventListener");
        new Function(CLIENT_ERROR_SCRIPT)();
        listeners.push(
            ...add.mock.calls.map(([type, listener]) => [type, listener as EventListener] as [string, EventListener])
        );
        add.mockRestore();
    }

    beforeEach(() => {
        bodies = [];
        listeners = [];
        sendBeacon.mockClear();
        Object.defineProperty(navigator, "sendBeacon", { value: sendBeacon, configurable: true });
        window.history.replaceState(null, "", "/reset-password?token=s3cret");
        loadPage();
    });
    afterEach(() => {
        for (const [type, listener] of listeners) window.removeEventListener(type, listener);
        Reflect.deleteProperty(navigator, "sendBeacon");
        delete window.__reportError;
        window.history.replaceState(null, "", "/");
    });

    const throwInPage = (error: unknown, message = "") =>
        window.dispatchEvent(new ErrorEvent("error", { error, message }));
    const reject = (reason: unknown) =>
        window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason }));
    const reports = () => Promise.all(bodies.map(async (body) => JSON.parse(await body.text())));

    it("sends an uncaught error to this site, with the page's path but never its query", async () => {
        throwInPage(new TypeError("x is not a function"));
        expect(sendBeacon).toHaveBeenCalledWith(CLIENT_ERROR_PATH, expect.any(Blob));
        expect(bodies[0]?.type).toBe("application/json");
        expect(await reports()).toEqual([
            {
                kind: "error",
                name: "TypeError",
                message: "x is not a function",
                stack: expect.stringContaining("TypeError: x is not a function"),
                page: "/reset-password",
                version: expect.stringMatching(/^\d+\.\d+\.\d+$/),
            },
        ]);
        expect(await bodies[0]?.text()).not.toContain("s3cret");
    });

    it("sends a promise nobody caught, also when it was rejected with plain text", async () => {
        reject(new Error("load failed"));
        reject("just text");
        reject("toString"); // also a name every plain object already has
        reject(""); // the server refuses a report without a message
        expect((await reports()).map(({ kind, message }) => [kind, message])).toEqual([
            ["promise", "load failed"],
            ["promise", "just text"],
            ["promise", "toString"],
            ["promise", "(no message)"],
        ]);
    });

    it("sends what React caught when the error boundary hands it over", async () => {
        window.__reportError?.(new Error("render exploded"));
        expect(await reports()).toMatchObject([{ kind: "render", message: "render exploded" }]);
    });

    it("sends an error the browser gives only as text, like a script it can't read", async () => {
        throwInPage(null, "Uncaught SyntaxError: Unexpected token '?'");
        expect(await reports()).toMatchObject([
            { kind: "error", message: "Uncaught SyntaxError: Unexpected token '?'" },
        ]);
    });

    it("sends the same error once, and at most ten different ones per page load", () => {
        const same = new Error("again");
        throwInPage(same);
        throwInPage(same);
        expect(sendBeacon).toHaveBeenCalledTimes(1);
        for (let i = 0; i < 20; i++) throwInPage(new Error(`error ${i}`));
        expect(MAX_REPORTS_PER_PAGE).toBe(10);
        expect(sendBeacon).toHaveBeenCalledTimes(10);
    });

    it("leaves out what isn't this app's: browser extensions, the ResizeObserver notice, another site's script", () => {
        const extension = new Error("theirs");
        extension.stack = "Error: theirs\n    at chrome-extension://abc/content.js:1:1";
        throwInPage(extension);
        throwInPage(null, "ResizeObserver loop completed with undelivered notifications.");
        throwInPage(null, "Script error.");
        expect(sendBeacon).not.toHaveBeenCalled();
    });

    it("cuts a huge message and stack, so the report is never refused for its size", async () => {
        const huge = new Error("m".repeat(50_000));
        huge.stack = "s".repeat(500_000);
        throwInPage(huge);
        expect(bodies[0]?.size).toBeLessThan(10_000);
    });

    it("never causes an error of its own in a browser that can't send", () => {
        Reflect.deleteProperty(navigator, "sendBeacon");
        const failed = vi.fn();
        window.addEventListener("error", failed);
        listeners.push(["error", failed]);
        expect(() => window.__reportError?.(new Error("x"))).not.toThrow();
        expect(failed).not.toHaveBeenCalled();
    });
});
