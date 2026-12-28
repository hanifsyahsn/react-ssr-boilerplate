import { useEffect, useRef } from "react";

/**
 * Calls `callback` every `intervalMs` while the tab is visible (AD-33); `null` = off. A tab in the background asks for
 * nothing, and catches up as soon as it is visible again if a call was due. The first call comes after one interval.
 *
 * The next interval starts when the call is finished, a returned promise included, so a slow server never gets a second
 * request on top of the first. With `useApi`: `usePolling(reload, 30_000)`.
 */
export function usePolling(callback: () => unknown, intervalMs: number | null): void {
    const latest = useRef(callback);
    useEffect(() => {
        latest.current = callback;
    });

    useEffect(() => {
        if (intervalMs === null) return;
        let timer: ReturnType<typeof setTimeout>;
        let due = 0;
        let running = false;
        let stopped = false;

        const run = async () => {
            clearTimeout(timer);
            running = true;
            try {
                await latest.current();
            } finally {
                running = false;
                if (!stopped) plan();
            }
        };
        const runWhenDue = () => {
            if (document.visibilityState === "visible" && !running && Date.now() >= due) void run();
        };
        // The timer decides, not the clock: a clock that was set back, or is a millisecond behind, must not end the
        // polling. The clock is for a tab that slept, whose timer slept with it.
        const onTimer = () => {
            due = 0;
            runWhenDue();
        };
        const plan = () => {
            due = Date.now() + intervalMs;
            timer = setTimeout(onTimer, intervalMs);
        };

        plan();
        document.addEventListener("visibilitychange", runWhenDue);
        return () => {
            stopped = true;
            clearTimeout(timer);
            document.removeEventListener("visibilitychange", runWhenDue);
        };
    }, [intervalMs]);
}
