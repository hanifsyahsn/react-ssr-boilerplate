import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePolling } from "./usePolling";

const MINUTE = 60_000;
let visibility: DocumentVisibilityState = "visible";

/** The tab goes to the background or comes back. */
const turn = (state: DocumentVisibilityState) =>
    act(async () => {
        visibility = state;
        document.dispatchEvent(new Event("visibilitychange"));
    });
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** A call that takes until the test says so. */
function slowCall() {
    let finish = () => {};
    const call = vi.fn(
        () =>
            new Promise<void>((resolve) => {
                finish = resolve;
            })
    );
    return { call, finish: () => act(async () => finish()) };
}

describe("usePolling (AD-33)", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        visibility = "visible";
        vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("calls after every interval, not at the start", async () => {
        const call = vi.fn();
        renderHook(() => usePolling(call, MINUTE));
        expect(call).not.toHaveBeenCalled();
        await pass(3 * MINUTE);
        expect(call).toHaveBeenCalledTimes(3);
    });

    it("asks for nothing while the tab is hidden, and once as soon as it is visible again", async () => {
        const call = vi.fn();
        renderHook(() => usePolling(call, MINUTE));
        await turn("hidden");
        await pass(10 * MINUTE);
        expect(call).not.toHaveBeenCalled();
        await turn("visible");
        expect(call).toHaveBeenCalledTimes(1);
        await pass(MINUTE - 1);
        expect(call).toHaveBeenCalledTimes(1);
        await pass(1);
        expect(call).toHaveBeenCalledTimes(2);
    });

    it.each(["visible", "hidden"] as const)(
        "goes on when the computer's clock is set back while the tab is %s",
        async (tab) => {
            const call = vi.fn();
            renderHook(() => usePolling(call, MINUTE));
            await turn(tab);
            vi.setSystemTime(Date.now() - 60 * MINUTE);
            await pass(MINUTE);
            await turn("visible");
            expect(call).toHaveBeenCalledTimes(1);
        }
    );

    it("catches up at once after the computer slept, its timers too", async () => {
        const call = vi.fn();
        renderHook(() => usePolling(call, MINUTE));
        await turn("hidden");
        vi.setSystemTime(Date.now() + 60 * MINUTE);
        await turn("visible");
        expect(call).toHaveBeenCalledTimes(1);
    });

    it("doesn't call early after a quick look at another tab", async () => {
        const call = vi.fn();
        renderHook(() => usePolling(call, MINUTE));
        await turn("hidden");
        await pass(MINUTE / 2);
        await turn("visible");
        expect(call).not.toHaveBeenCalled();
        await pass(MINUTE / 2);
        expect(call).toHaveBeenCalledTimes(1);
    });

    it("waits for a slow call before it starts the next interval, also when the tab comes back meanwhile", async () => {
        const { call, finish } = slowCall();
        renderHook(() => usePolling(call, MINUTE));
        await pass(5 * MINUTE);
        await turn("hidden");
        await turn("visible");
        expect(call).toHaveBeenCalledTimes(1);
        await finish();
        await pass(MINUTE - 1);
        expect(call).toHaveBeenCalledTimes(1);
        await pass(1);
        expect(call).toHaveBeenCalledTimes(2);
    });

    it("goes on after a call that failed, and doesn't hide the failure from the error report (AD-43)", async () => {
        const reported = vi.fn();
        process.on("unhandledRejection", reported);
        const call = vi.fn().mockRejectedValueOnce(new Error("no"));
        renderHook(() => usePolling(call, MINUTE));
        await pass(2 * MINUTE);
        vi.useRealTimers();
        await new Promise((resolve) => setTimeout(resolve, 10));
        process.off("unhandledRejection", reported);
        expect(call).toHaveBeenCalledTimes(2);
        expect(reported).toHaveBeenCalledTimes(1);
    });

    it("calls the newest callback, without starting the interval again", async () => {
        const [first, second] = [vi.fn(), vi.fn()];
        const { rerender } = renderHook(({ call }) => usePolling(call, MINUTE), { initialProps: { call: first } });
        await pass(MINUTE / 2);
        rerender({ call: second });
        await pass(MINUTE / 2);
        expect(first).not.toHaveBeenCalled();
        expect(second).toHaveBeenCalledTimes(1);
    });

    it("is off with null and starts with an interval", async () => {
        const call = vi.fn();
        const { rerender } = renderHook(({ every }) => usePolling(call, every), {
            initialProps: { every: null as number | null },
        });
        await pass(5 * MINUTE);
        await turn("visible");
        expect(call).not.toHaveBeenCalled();
        rerender({ every: MINUTE });
        await pass(MINUTE);
        expect(call).toHaveBeenCalledTimes(1);
        rerender({ every: null });
        await pass(5 * MINUTE);
        expect(call).toHaveBeenCalledTimes(1);
    });

    it("stops when the page is left, also in the middle of a call", async () => {
        const { call, finish } = slowCall();
        const { unmount } = renderHook(() => usePolling(call, MINUTE));
        await pass(MINUTE);
        unmount();
        await finish();
        await pass(5 * MINUTE);
        await turn("visible");
        expect(call).toHaveBeenCalledTimes(1);
    });
});
