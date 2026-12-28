import { useLayoutEffect } from "react";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useRetryWait } from "./useRetryWait";

beforeEach(() => {
    vi.useFakeTimers();
});
afterEach(() => {
    vi.useRealTimers();
});

/** `stallMs`: how long the page hangs between showing the wait and starting its clock. */
function Page({ stallMs = 0 }: { stallMs?: number }) {
    const { waitSeconds, startWait } = useRetryWait();
    const waiting = waitSeconds > 0;
    useLayoutEffect(() => {
        if (waiting) vi.setSystemTime(Date.now() + stallMs);
    }, [waiting, stallMs]);
    return (
        <button type="button" disabled={waiting} onClick={() => startWait(3)}>
            {waiting ? `Wait ${waitSeconds} s` : "Send"}
        </button>
    );
}

const button = () => screen.getByRole("button");
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

it("counts the seconds down, then lets the user go on", async () => {
    render(<Page />);
    act(() => button().click());
    expect(button()).toHaveTextContent("Wait 3 s");
    await pass(1000);
    expect(button()).toHaveTextContent("Wait 2 s");
    await pass(1000);
    expect(button()).toHaveTextContent("Wait 1 s");
    expect(button()).toBeDisabled();
    await pass(1000);
    expect(button()).toBeEnabled();
});

it.each([
    ["as long as the wait", 3000],
    ["longer than the wait", 10_000],
])("a page that hangs %s when it starts doesn't keep the button off for good", async (_name, stallMs) => {
    render(<Page stallMs={stallMs} />);
    act(() => button().click());
    await pass(1000);
    expect(button()).toBeEnabled();
});

it("a page that hangs shorter than the wait keeps the button off until the wait is over", async () => {
    render(<Page stallMs={1500} />);
    act(() => button().click());
    expect(button()).toBeDisabled();
    await pass(1000);
    expect(button()).toHaveTextContent("Wait 1 s");
    expect(button()).toBeDisabled();
    await pass(1000);
    expect(button()).toBeEnabled();
});

it("can wait again after a wait is over", async () => {
    render(<Page />);
    act(() => button().click());
    await pass(3000);
    act(() => button().click());
    expect(button()).toHaveTextContent("Wait 3 s");
    await pass(3000);
    expect(button()).toBeEnabled();
});
