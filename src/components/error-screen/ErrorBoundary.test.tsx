import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { ErrorBoundary } from "./ErrorBoundary";
import { ERROR_MESSAGE, ERROR_TITLE } from "./errorText";

// AD-28: the client half. A render error below the boundary gives the fixed
// screen (never the error), is logged, and the next navigation tries again.

function Boom(): never {
    throw new Error("secret detail: db password is hunter2");
}

function ArrivalBoom(): never {
    throw new Error("crash on arrival");
}

function OtherBoom(): never {
    throw new Error("other crash");
}

/** Renders the boundary around a small route table, with links outside it (like App's nav). */
function renderAt(route: string) {
    return render(
        <MemoryRouter initialEntries={[route]}>
            <nav>
                <Link to="/ok">Ok</Link> <Link to="/boom">Boom</Link>
            </nav>
            <ErrorBoundary>
                <Routes>
                    <Route path="/ok" element={<p>fine page</p>} />
                    <Route path="/boom" element={<Boom />} />
                </Routes>
            </ErrorBoundary>
        </MemoryRouter>
    );
}

function silenceErrors() {
    return vi.spyOn(console, "error").mockImplementation(() => {});
}

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("Top-level error boundary (AD-28)", () => {
    it("renders the page normally when nothing throws", () => {
        renderAt("/ok");
        expect(screen.getByText("fine page")).toBeInTheDocument();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("shows the fixed 'Something went wrong' screen with a Reload button instead of a page that throws", () => {
        silenceErrors();
        renderAt("/boom");

        const alert = screen.getByRole("alert");
        expect(screen.getByRole("heading", { name: ERROR_TITLE })).toBeInTheDocument();
        expect(alert).toHaveTextContent(ERROR_MESSAGE);
        expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
        // The links outside the boundary stay on screen.
        expect(screen.getByRole("link", { name: "Ok" })).toBeInTheDocument();
    });

    it("never shows the error's message to the visitor", () => {
        silenceErrors();
        const { container } = renderAt("/boom");
        expect(container).not.toHaveTextContent("hunter2");
        expect(container).not.toHaveTextContent("secret detail");
    });

    it("logs the render error to the console", () => {
        const error = silenceErrors();
        renderAt("/boom");
        expect(error).toHaveBeenCalledWith(
            "[ui] render error",
            expect.objectContaining({ message: "secret detail: db password is hunter2" }),
            expect.any(String)
        );
    });

    it("hands the error to the page's reporter, which sends it to the server log (AD-43)", () => {
        silenceErrors();
        const report = vi.fn();
        vi.stubGlobal("__reportError", report);
        renderAt("/boom");
        expect(report).toHaveBeenCalledTimes(1);
        expect(report).toHaveBeenCalledWith(
            expect.objectContaining({ message: "secret detail: db password is hunter2" })
        );
        vi.unstubAllGlobals();
    });

    it("reloads the page when Reload is clicked", async () => {
        silenceErrors();
        const reload = vi.fn();
        vi.stubGlobal("location", { reload });
        renderAt("/boom");

        await userEvent.setup().click(screen.getByRole("button", { name: "Reload" }));

        expect(reload).toHaveBeenCalledTimes(1);
    });

    it("drops the error screen and renders the next page after a navigation", async () => {
        silenceErrors();
        renderAt("/boom");
        expect(screen.getByRole("alert")).toBeInTheDocument();

        await userEvent.setup().click(screen.getByRole("link", { name: "Ok" }));

        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(screen.getByText("fine page")).toBeInTheDocument();
    });

    it("logs a page that crashes on arrival once, not twice (arriving is no navigation away from the error screen)", async () => {
        const error = silenceErrors();
        render(
            <MemoryRouter initialEntries={["/ok"]}>
                <Link to="/boom">Boom</Link>
                <ErrorBoundary>
                    <Routes>
                        <Route path="/ok" element={<p>fine page</p>} />
                        <Route path="/boom" element={<ArrivalBoom />} />
                    </Routes>
                </ErrorBoundary>
            </MemoryRouter>
        );

        await userEvent.setup().click(screen.getByRole("link", { name: "Boom" }));

        expect(screen.getByRole("alert")).toBeInTheDocument();
        expect(error.mock.calls.filter(([first]) => first === "[ui] render error")).toHaveLength(1);
    });

    it("renders the next crashing page after a navigation from the error screen, and logs it once", async () => {
        const error = silenceErrors();
        render(
            <MemoryRouter initialEntries={["/boom"]}>
                <Link to="/other">Other</Link>
                <ErrorBoundary>
                    <Routes>
                        <Route path="/boom" element={<Boom />} />
                        <Route path="/other" element={<OtherBoom />} />
                    </Routes>
                </ErrorBoundary>
            </MemoryRouter>
        );
        error.mockClear();

        await userEvent.setup().click(screen.getByRole("link", { name: "Other" }));

        expect(screen.getByRole("alert")).toBeInTheDocument();
        const logged = error.mock.calls.filter(([first]) => first === "[ui] render error");
        expect(logged).toHaveLength(1);
        expect(logged[0][1]).toMatchObject({ message: "other crash" });
    });

    it("shows the error screen again when the visitor navigates back to a page that still throws", async () => {
        silenceErrors();
        const user = userEvent.setup();
        renderAt("/ok");

        await user.click(screen.getByRole("link", { name: "Boom" }));
        expect(screen.getByRole("alert")).toBeInTheDocument();

        await user.click(screen.getByRole("link", { name: "Ok" }));
        expect(screen.getByText("fine page")).toBeInTheDocument();

        await user.click(screen.getByRole("link", { name: "Boom" }));
        expect(screen.getByRole("alert")).toBeInTheDocument();
    });
});
