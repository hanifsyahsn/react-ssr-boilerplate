import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import ChangePasswordPage from "./ChangePasswordPage";
import { AuthEnums } from "../../enums/auth";
import { setStore } from "../../store/storeRef";
import { PASSWORD_CHANGED } from "../../service/session";
import {
    API,
    TEST_CURRENT_PASSWORD,
    apiError,
    fieldError,
    server,
    setupMswServer,
} from "../../test/mswServer";
import { authenticated, makeStore, renderWithProviders } from "../../test/render";

// Integration: ChangePasswordPage -> authApi -> axios (with its 401 refresh) -> (fake) backend.
setupMswServer();

const NEW_PASSWORD = "N3w-Passw0rd";

function renderPage() {
    return renderWithProviders(<ChangePasswordPage />, {
        route: "/account/password",
        store: makeStore(authenticated),
    });
}

/** Counts the change requests that reach the backend and records the last body. */
function watchChanges(answer = () => new HttpResponse(null, { status: 204 })) {
    const seen = { calls: 0, body: undefined as unknown };
    server.use(
        http.post(`${API}/auth/password-changes`, async ({ request }) => {
            seen.calls += 1;
            seen.body = await request.json();
            return answer();
        })
    );
    return seen;
}

async function change(current = TEST_CURRENT_PASSWORD, next = NEW_PASSWORD) {
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Current password"), current);
    await user.type(screen.getByLabelText("New password"), next);
    await user.click(screen.getByRole("button", { name: "Change password" }));
}

describe("Change password page", () => {
    it("sends the current and the new password as a password-changes document", async () => {
        const seen = watchChanges();
        renderPage();

        await change();

        await waitFor(() => expect(seen.calls).toBe(1));
        expect(seen.body).toEqual({
            data: {
                type: "password-changes",
                attributes: { current_password: TEST_CURRENT_PASSWORD, password: NEW_PASSWORD },
            },
        });
    });

    it("after a 204 says it worked, clears both fields and stays signed in on this page", async () => {
        const { store, location } = renderPage();

        await change();

        expect(await screen.findByText(PASSWORD_CHANGED)).toHaveAttribute("role", "status");
        expect(screen.getByLabelText("Current password")).toHaveValue("");
        expect(screen.getByLabelText("New password")).toHaveValue("");
        expect(store.getState().data.auth.status).toBe(AuthEnums.AUTHENTICATED);
        expect(location()).toBe("/account/password");
    });

    it("the success message goes away when the next change is sent", async () => {
        renderPage();
        await change();
        await screen.findByText(PASSWORD_CHANGED);

        await change("wrong-current", NEW_PASSWORD);

        await waitFor(() =>
            expect(screen.getByLabelText("Current password")).toHaveAccessibleDescription(
                "The current password is incorrect."
            )
        );
        expect(screen.queryByText(PASSWORD_CHANGED)).not.toBeInTheDocument();
    });

    it("shows a wrong current password under its field and keeps the new one typed", async () => {
        renderPage();

        await change("wrong-current", NEW_PASSWORD);

        const field = screen.getByLabelText("Current password");
        await waitFor(() => expect(field).toHaveAccessibleDescription("The current password is incorrect."));
        expect(field).toHaveAttribute("aria-invalid", "true");
        expect(screen.getByLabelText("New password")).toHaveValue(NEW_PASSWORD);
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("refuses a new password under 8 characters before sending anything, naming it New password", async () => {
        const seen = watchChanges();
        renderPage();

        await change(TEST_CURRENT_PASSWORD, "short");

        expect(screen.getByLabelText("New password")).toHaveAccessibleDescription(
            "New password must be at least 8 characters long."
        );
        expect(seen.calls).toBe(0);
    });

    it("shows the server's message for the new password under that field", async () => {
        server.use(
            http.post(`${API}/auth/password-changes`, () =>
                fieldError("password", "New password contains a character that isn't in Unicode yet; remove it.")
            )
        );
        renderPage();

        await change();

        await waitFor(() =>
            expect(screen.getByLabelText("New password")).toHaveAccessibleDescription(
                "New password contains a character that isn't in Unicode yet; remove it."
            )
        );
    });

    it("on a 429 (too many wrong current passwords) keeps the button off for the Retry-After seconds", async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            server.use(
                http.post(`${API}/auth/password-changes`, () => {
                    const res = apiError(
                        429,
                        "too_many_requests",
                        "Too many wrong attempts. Please wait a few minutes and try again.",
                        "Too Many Requests"
                    );
                    res.headers.set("Retry-After", "2");
                    return res;
                })
            );
            renderPage();

            await change();

            expect(await screen.findByRole("alert")).toHaveTextContent("Too many wrong attempts.");
            const button = screen.getByRole("button", { name: "Change password" });
            expect(button).toBeDisabled();
            expect(screen.getByText("You can try again in 2 s.")).toBeInTheDocument();

            await act(() => vi.advanceTimersByTimeAsync(2000));

            await waitFor(() => expect(button).toBeEnabled());
        } finally {
            vi.useRealTimers();
        }
    });

    it("an expired access token is refreshed once and the change retried, not shown as an error", async () => {
        let refreshes = 0;
        let fresh = false;
        const seen = watchChanges(() =>
            fresh ? new HttpResponse(null, { status: 204 }) : apiError(401, "unauthorized", "Token expired.")
        );
        server.use(
            http.post(`${API}/auth/refresh`, () => {
                refreshes += 1;
                fresh = true;
                return HttpResponse.json({ meta: {} });
            })
        );
        renderPage();

        await change();

        expect(await screen.findByText(PASSWORD_CHANGED)).toHaveAttribute("role", "status");
        expect(refreshes).toBe(1);
        expect(seen.calls).toBe(2);
    });

    it("an ended session signs out here (the page's guard then goes to login)", async () => {
        server.use(
            http.post(`${API}/auth/password-changes`, () =>
                apiError(401, "session_ended", "Your session has ended. Please log in again.")
            )
        );
        const { store } = renderPage();
        setStore(store); // the axios interceptor signs out through the app's store, as the client entry wires it

        await change();

        await waitFor(() => expect(store.getState().data.auth.status).toBe(AuthEnums.UNAUTHENTICATED));
    });

    it("says the server can't be reached when the network fails", async () => {
        server.use(http.post(`${API}/auth/password-changes`, () => HttpResponse.error()));
        renderPage();

        await change();

        expect(await screen.findByRole("alert")).toHaveTextContent(
            "Can't reach the server. Please check your connection and try again."
        );
    });

    it("two submits in the same moment (before React re-renders) still send one request", async () => {
        const seen = watchChanges();
        renderPage();
        const user = userEvent.setup();
        await user.type(screen.getByLabelText("Current password"), TEST_CURRENT_PASSWORD);
        await user.type(screen.getByLabelText("New password"), NEW_PASSWORD);

        const form = screen.getByLabelText("New password").closest("form") as HTMLFormElement;
        act(() => {
            fireEvent.submit(form);
            fireEvent.submit(form);
        });

        expect(await screen.findByText(PASSWORD_CHANGED)).toBeInTheDocument();
        expect(seen.calls).toBe(1);
    });

    it("both fields are masked with their own show / hide button and keep their autocomplete (AD-24)", async () => {
        renderPage();
        const current = screen.getByLabelText("Current password");
        const next = screen.getByLabelText("New password");

        expect(current).toHaveAttribute("type", "password");
        expect(current).toHaveAttribute("autocomplete", "current-password");
        expect(next).toHaveAttribute("type", "password");
        expect(next).toHaveAttribute("autocomplete", "new-password");
        const [showCurrent] = screen.getAllByRole("button", { name: "Show password" });
        await userEvent.setup().click(showCurrent);
        expect(current).toHaveAttribute("type", "text");
        expect(next).toHaveAttribute("type", "password");
    });
});
