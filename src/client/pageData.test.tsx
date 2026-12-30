import { screen } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { bootClient, removePage, serverRender } from "../test/hydrate";
import { API, server, setupMswServer } from "../test/mswServer";
import { loadAllPages } from "../test/pages";

// A page with data of its own, taken over by the browser: the `/notes/:id` page of src/test/fixtureRoutes.tsx.
vi.mock("../routes", () => import("../test/fixtureRoutes"));
setupMswServer();

let consoleError: ReturnType<typeof vi.spyOn>;
let asked: string[];

beforeAll(loadAllPages);
beforeEach(() => {
    vi.resetModules();
    consoleError = vi.spyOn(console, "error");
    asked = [];
    server.use(
        http.get(`${API}/notes/:id`, ({ params }) => {
            asked.push(String(params.id));
            return HttpResponse.json({
                data: { type: "notes", id: String(params.id), attributes: { title: "loaded in the browser" } },
            });
        })
    );
});
afterEach(removePage);

/** Boots the client over the server's HTML and returns what React had to complain about. */
async function hydrationProblems() {
    const reported: unknown[] = [];
    const onError = (e: ErrorEvent) => reported.push(e.error ?? e.message);
    window.addEventListener("error", onError);
    try {
        await bootClient();
    } finally {
        window.removeEventListener("error", onError);
    }
    return [
        ...reported,
        ...consoleError.mock.calls.filter((args: unknown[]) => /hydrat/i.test(args.map(String).join(" "))),
    ];
}

describe("the browser takes over a page with data", () => {
    it("keeps the data the server loaded: the same nodes, and no second request for it", async () => {
        serverRender("/notes/7", false, { "note:7": { title: "loaded on the server" } });
        const title = screen.getByRole("heading", { name: "loaded on the server" });
        expect(await hydrationProblems()).toEqual([]);
        expect(title.isConnected).toBe(true);
        expect(title).toHaveTextContent("loaded on the server");
        expect(asked).toEqual([]);
    });

    it("keeps it too when the session check says at once that the session is over", async () => {
        const holder = await import("../store/storeRef");
        const { sessionEnded } = await import("../store");
        vi.spyOn(await import("../service/authApi"), "fetchMe").mockImplementation(async () => {
            holder.storeRef?.dispatch(sessionEnded({ notice: null }));
            throw new Error("ended");
        });
        serverRender("/notes/7", "checking", { "note:7": { title: "loaded on the server" } });
        const title = screen.getByRole("heading", { name: "loaded on the server" });
        expect(await hydrationProblems()).toEqual([]);
        expect(holder.storeRef?.getState().data.auth.status).toBe("UNAUTHENTICATED");
        expect(title.isConnected).toBe(true);
        expect(asked).toEqual([]);
    });

    it("loads the data the server could not get", async () => {
        serverRender("/notes/7");
        const heading = screen.getByRole("heading", { level: 1 });
        expect(await hydrationProblems()).toEqual([]);
        expect(heading.isConnected).toBe(true);
        expect(await screen.findByRole("heading", { name: "loaded in the browser" })).toBeInTheDocument();
        expect(asked).toEqual(["7"]);
    });

    it("keeps 'Page not found' of a page whose record doesn't exist, and doesn't ask for it again", async () => {
        serverRender("/notes/9", false, {}, "/notes/9");
        const heading = screen.getByRole("heading", { level: 1, name: "404 - Page Not Found" });
        expect(await hydrationProblems()).toEqual([]);
        expect(heading.isConnected).toBe(true);
        expect(asked).toEqual([]);
    });
});
