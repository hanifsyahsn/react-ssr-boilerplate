import { act, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { describe, expect, it } from "vitest";
import { useApi } from "./useApi";

/** A backend whose answers the test gives, one by one. */
function backend() {
    const requests: {
        signal: AbortSignal;
        answer: (data: string) => Promise<void>;
        fail: (error: unknown) => Promise<void>;
    }[] = [];
    const load = (signal: AbortSignal) =>
        new Promise<string>((resolve, reject) => {
            requests.push({
                signal,
                answer: (data) => act(async () => resolve(data)),
                fail: (error) => act(async () => reject(error)),
            });
        });
    return { requests, load };
}

function show(keepData = false) {
    const api = backend();
    const seen: string[] = [];
    const view = renderHook(
        ({ id }: { id: string | null }) => {
            const state = useApi(id, api.load, { keepData });
            seen.push(`${id}: ${state.data}`);
            return state;
        },
        { initialProps: { id: "a" as string | null } }
    );
    return { ...api, ...view, seen, state: () => view.result.current };
}

describe("useApi (AD-33)", () => {
    it("loads at once and gives the answer", async () => {
        const { requests, state } = show();
        expect(state()).toMatchObject({ data: undefined, error: null, loading: true });
        await requests[0].answer("A");
        expect(state()).toMatchObject({ data: "A", error: null, loading: false });
        expect(requests).toHaveLength(1);
    });

    it("keeps the old data on screen during a reload, so nothing flickers", async () => {
        const { requests, state } = show();
        await requests[0].answer("A");
        act(() => void state().reload());
        expect(state()).toMatchObject({ data: "A", loading: true });
        await requests[1].answer("A2");
        expect(state()).toMatchObject({ data: "A2", loading: false });
    });

    it("keeps the data next to the error when a reload fails, and drops the error when the next one works", async () => {
        const { requests, state } = show();
        await requests[0].answer("A");
        act(() => void state().reload());
        await requests[1].fail(new Error("The server is busy."));
        expect(state()).toMatchObject({ data: "A", loading: false });
        expect(state().error?.message).toBe("The server is busy.");
        act(() => void state().reload());
        await requests[2].answer("A3");
        expect(state()).toMatchObject({ data: "A3", error: null });
    });

    it("gives an Error also when something else was thrown", async () => {
        const { requests, state } = show();
        await requests[0].fail("offline");
        expect(state().error).toEqual(new Error("offline"));
        expect(state()).toMatchObject({ data: undefined, loading: false });
    });

    it("drops an answer that arrives after a newer request, whichever comes first", async () => {
        const { requests, state } = show();
        act(() => void state().reload());
        expect(requests[0].signal.aborted).toBe(true);
        await requests[1].answer("new");
        await requests[0].answer("old");
        expect(state()).toMatchObject({ data: "new", loading: false });
    });

    it("an old request that fails late neither shows an error nor ends the loading of the newer one", async () => {
        const { requests, state } = show();
        act(() => void state().reload());
        await requests[0].fail(new Error("aborted"));
        expect(state()).toMatchObject({ error: null, loading: true });
    });

    it("never shows one record's data under another key, not even for one render", async () => {
        const { requests, state, rerender, seen } = show();
        await requests[0].answer("A");
        rerender({ id: "b" });
        expect(state()).toMatchObject({ data: undefined, error: null, loading: true });
        await requests[1].fail(new Error("no"));
        expect(state().data).toBeUndefined();
        expect(state().error?.message).toBe("no");
        expect(seen).not.toContain("b: A");
    });

    it("keeps the data of the page before while the next page of a list loads, when asked to", async () => {
        const { requests, state, rerender } = show(true);
        await requests[0].answer("page 1");
        rerender({ id: "b" });
        expect(state()).toMatchObject({ data: "page 1", loading: true });
        await requests[1].answer("page 2");
        expect(state()).toMatchObject({ data: "page 2", loading: false });
    });

    it("asks for nothing while there is no key, and forgets the data when the key goes", async () => {
        const { requests, state, rerender } = show(true);
        await requests[0].answer("A");
        rerender({ id: null });
        expect(state()).toMatchObject({ data: undefined, error: null, loading: false });
        await act(() => state().reload());
        expect(requests).toHaveLength(1);
    });

    it.each([
        ["the same key", "a", false],
        ["another key of the same list", "b", true],
    ])("never shows the next user what the one before had loaded: logout, then %s", async (_what, next, keepData) => {
        const { requests, state, rerender } = show(keepData);
        await requests[0].answer("of the first user");
        rerender({ id: null });
        rerender({ id: next });
        expect(state()).toMatchObject({ data: undefined, error: null, loading: true });
        await requests[1].fail(new Error("no"));
        expect(state()).toMatchObject({ data: undefined, loading: false });
    });

    it("ends the request when the page is left", () => {
        const { requests, unmount } = show();
        unmount();
        expect(requests[0].signal.aborted).toBe(true);
    });

    it("the promise of a reload resolves when the answer is in, also for an error", async () => {
        const { requests, state } = show();
        await requests[0].answer("A");
        let done = false;
        act(() => {
            void state()
                .reload()
                .then(() => {
                    done = true;
                });
        });
        expect(done).toBe(false);
        await requests[1].fail(new Error("no"));
        expect(done).toBe(true);
    });

    it("works in StrictMode, where React mounts everything twice", async () => {
        const { requests, load } = backend();
        const { result } = renderHook(() => useApi("a", load), { wrapper: StrictMode });
        await requests[requests.length - 1].answer("A");
        expect(result.current).toMatchObject({ data: "A", loading: false });
    });
});
