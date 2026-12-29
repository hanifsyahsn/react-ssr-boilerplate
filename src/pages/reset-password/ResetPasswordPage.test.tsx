import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { useLocation } from "react-router";
import ResetPasswordPage from "./ResetPasswordPage";
import { AuthEnums } from "../../enums/auth";
import { INVALID_LINK, PASSWORD_RESET_NOTICE } from "../../service/session";
import { API, TEST_RESET_TOKEN, apiError, fieldError, server, setupMswServer } from "../../test/mswServer";
import { authenticated, makeStore, renderWithProviders } from "../../test/render";
import type { LoginChallenge } from "../../types/auth";

// Integration: ResetPasswordPage -> authApi -> axios -> (fake) backend, and the store after a reset.
setupMswServer();

const LINK = `/reset-password?token=${TEST_RESET_TOKEN}`;

/** Prints the address bar's query, so a test can see the token leave it. */
function SearchProbe() {
    return <div data-testid="search">{useLocation().search}</div>;
}

function renderPage(route = LINK, store = makeStore()) {
    return renderWithProviders(
        <>
            <ResetPasswordPage />
            <SearchProbe />
        </>,
        { route, store }
    );
}

/** Counts the reset requests that reach the backend and records the last body. */
function watchResets() {
    const seen = { calls: 0, body: undefined as unknown };
    server.use(
        http.post(`${API}/auth/password-resets`, async ({ request }) => {
            seen.calls += 1;
            seen.body = await request.json();
            return new HttpResponse(null, { status: 204 });
        })
    );
    return seen;
}

async function setPassword(password: string) {
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("New password"), password);
    await user.click(screen.getByRole("button", { name: "Set new password" }));
}

const pendingLogin: LoginChallenge = {
    token: "pending",
    emailMasked: "d***@example.com",
    expiresAt: Date.now() + 60_000,
    resendAvailableAt: Date.now(),
    resendsLeft: 3,
};

describe("Reset password page", () => {
    it("takes the token out of the address bar once the page runs, and keeps any other query", async () => {
        renderPage(`/reset-password?token=${TEST_RESET_TOKEN}&lang=en`);

        await waitFor(() => expect(screen.getByTestId("search")).toHaveTextContent(/^\?lang=en$/));
        expect(screen.getByLabelText("New password")).toBeInTheDocument();
    });

    it("sends the link's token with the new password, even though the address bar no longer has it", async () => {
        const seen = watchResets();
        renderPage();
        await waitFor(() => expect(screen.getByTestId("search")).toBeEmptyDOMElement());

        await setPassword("N3w-Passw0rd");

        await waitFor(() => expect(seen.calls).toBe(1));
        expect(seen.body).toEqual({
            data: { type: "password-resets", attributes: { token: TEST_RESET_TOKEN, password: "N3w-Passw0rd" } },
        });
    });

    it("after a reset signs out here too (every session ended) and goes to login with the fixed notice", async () => {
        const store = makeStore({ ...authenticated, loginChallenge: pendingLogin });
        const { location } = renderPage(LINK, store);

        await setPassword("N3w-Passw0rd");

        await waitFor(() => expect(location()).toBe("/auth/login"));
        expect(screen.getByTestId("search")).toHaveTextContent("?reason=password_reset");
        const { data } = store.getState();
        expect(data.auth).toEqual({ user: null, status: AuthEnums.UNAUTHENTICATED });
        expect(data.authNotice).toBe(PASSWORD_RESET_NOTICE);
        expect(data.loginChallenge).toBeNull();
    });

    it("opened without a token, says the link is invalid and offers a new one instead of the form", () => {
        renderPage("/reset-password");

        expect(screen.getByRole("alert")).toHaveTextContent(INVALID_LINK);
        expect(screen.getByRole("link", { name: "Ask for a new link" })).toHaveAttribute(
            "href",
            "/auth/forgot-password"
        );
        expect(screen.queryByLabelText("New password")).not.toBeInTheDocument();
    });

    it("a used or expired link shows the backend's text and a way to ask for a new one, and the form goes", async () => {
        const store = makeStore(authenticated);
        renderPage("/reset-password?token=used-token", store);

        await setPassword("N3w-Passw0rd");

        expect(await screen.findByRole("alert")).toHaveTextContent(
            "This link is invalid or has expired. Ask for a new one."
        );
        expect(screen.getByRole("link", { name: "Ask for a new link" })).toHaveAttribute(
            "href",
            "/auth/forgot-password"
        );
        expect(screen.queryByLabelText("New password")).not.toBeInTheDocument();
        expect(store.getState().data.auth.status).toBe(AuthEnums.AUTHENTICATED);
    });

    it("refuses a password under 8 characters before sending it, with the backend's text", async () => {
        const seen = watchResets();
        renderPage();

        await setPassword("short");

        expect(screen.getByLabelText("New password")).toHaveAccessibleDescription(
            "Password must be at least 8 characters long."
        );
        expect(screen.getByLabelText("New password")).toHaveAttribute("aria-invalid", "true");
        expect(seen.calls).toBe(0);
    });

    it("refuses a password over 72 bytes before sending it (37 accented letters are 74 bytes)", async () => {
        const seen = watchResets();
        renderPage();

        await setPassword("é".repeat(37));

        expect(screen.getByLabelText("New password")).toHaveAccessibleDescription(/must be at most 72 bytes/);
        expect(seen.calls).toBe(0);
    });

    it("shows the backend's own password message under the field (e.g. a character Unicode hasn't assigned)", async () => {
        server.use(
            http.post(`${API}/auth/password-resets`, () =>
                fieldError("password", "Password contains a character that isn't in Unicode yet; remove it.")
            )
        );
        renderPage();

        await setPassword("N3w-Passw0rd");

        await waitFor(() =>
            expect(screen.getByLabelText("New password")).toHaveAccessibleDescription(
                "Password contains a character that isn't in Unicode yet; remove it."
            )
        );
    });

    it("on a 429 shows the message and keeps the button off for the Retry-After seconds", async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            server.use(
                http.post(`${API}/auth/password-resets`, () => {
                    const res = apiError(
                        429,
                        "too_many_requests",
                        "Too many attempts. Please wait a few minutes and try again.",
                        "Too Many Requests"
                    );
                    res.headers.set("Retry-After", "2");
                    return res;
                })
            );
            renderPage();

            await setPassword("N3w-Passw0rd");

            expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts.");
            const button = screen.getByRole("button", { name: "Set new password" });
            expect(button).toBeDisabled();
            expect(screen.getByText("You can try again in 2 s.")).toBeInTheDocument();

            await act(() => vi.advanceTimersByTimeAsync(2000));

            await waitFor(() => expect(button).toBeEnabled());
        } finally {
            vi.useRealTimers();
        }
    });

    it("says the server can't be reached when the network fails, and keeps the form", async () => {
        server.use(http.post(`${API}/auth/password-resets`, () => HttpResponse.error()));
        renderPage();

        await setPassword("N3w-Passw0rd");

        expect(await screen.findByRole("alert")).toHaveTextContent(
            "Can't reach the server. Please check your connection and try again."
        );
        expect(screen.getByLabelText("New password")).toHaveValue("N3w-Passw0rd");
    });

    it("sends one request for a double submit (the link works once)", async () => {
        let calls = 0;
        server.use(
            http.post(`${API}/auth/password-resets`, async () => {
                calls += 1;
                await delay(50);
                return new HttpResponse(null, { status: 204 });
            })
        );
        const { location } = renderPage();
        const user = userEvent.setup();
        await user.type(screen.getByLabelText("New password"), "N3w-Passw0rd");

        await user.keyboard("{Enter}{Enter}");

        await waitFor(() => expect(location()).toBe("/auth/login"));
        expect(calls).toBe(1);
    });

    it("two submits in the same moment (before React re-renders) still send one reset", async () => {
        const seen = watchResets();
        const { location } = renderPage();
        await userEvent.setup().type(screen.getByLabelText("New password"), "N3w-Passw0rd");

        const form = screen.getByLabelText("New password").closest("form") as HTMLFormElement;
        act(() => {
            fireEvent.submit(form);
            fireEvent.submit(form);
        });

        await waitFor(() => expect(location()).toBe("/auth/login"));
        expect(seen.calls).toBe(1);
    });

    it("uses the shared show / hide password field for a new password (AD-24)", () => {
        renderPage();

        const field = screen.getByLabelText("New password");
        expect(field).toHaveAttribute("type", "password");
        expect(field).toHaveAttribute("autocomplete", "new-password");
        expect(field).toBeRequired();
        expect(screen.getByRole("button", { name: "Show password" })).toHaveAttribute("aria-pressed", "false");
    });
});
