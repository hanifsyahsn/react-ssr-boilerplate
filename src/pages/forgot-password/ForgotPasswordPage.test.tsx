import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import ForgotPasswordPage from "./ForgotPasswordPage";
import LoginPage from "../login/LoginPage";
import { API, RESET_LINK_SENT, apiError, fieldError, server, setupMswServer } from "../../test/mswServer";
import { renderWithProviders } from "../../test/render";

// Integration: ForgotPasswordPage -> authApi -> axios -> (fake) backend.
setupMswServer();

async function send(email: string) {
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Email"), email);
    await user.click(screen.getByRole("button", { name: "Send reset link" }));
}

describe("Forgot password page", () => {
    it("is reached from the login page's Forgot password? link", async () => {
        const { location } = renderWithProviders(<LoginPage />, { route: "/auth/login" });

        await userEvent.setup().click(screen.getByRole("link", { name: "Forgot password?" }));

        expect(location()).toBe("/auth/forgot-password");
    });

    it("sends the email and shows the backend's message instead of the form", async () => {
        renderWithProviders(<ForgotPasswordPage />, { route: "/auth/forgot-password" });

        await send("jane@example.com");

        expect(await screen.findByText(RESET_LINK_SENT)).toHaveAttribute("role", "status");
        expect(screen.getByRole("heading", { name: "Check your email" })).toBeInTheDocument();
        expect(screen.queryByLabelText("Email")).not.toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Back to sign in" })).toHaveAttribute("href", "/auth/login");
    });

    it("shows the same message for an email with no account (the page never tells which emails exist)", async () => {
        renderWithProviders(<ForgotPasswordPage />, { route: "/auth/forgot-password" });

        await send("nobody@example.com");

        expect(await screen.findByText(RESET_LINK_SENT)).toHaveAttribute("role", "status");
    });

    it("shows the backend's validation message under the email field and keeps what was typed", async () => {
        server.use(
            http.post(`${API}/auth/password-reset-requests`, () =>
                fieldError("email", "Email must be a valid email address.")
            )
        );
        renderWithProviders(<ForgotPasswordPage />, { route: "/auth/forgot-password" });

        await send("jane@example.com");

        const field = screen.getByLabelText("Email");
        await waitFor(() => expect(field).toHaveAccessibleDescription("Email must be a valid email address."));
        expect(field).toHaveAttribute("aria-invalid", "true");
        expect(field).toHaveValue("jane@example.com");
        expect(screen.queryByText(RESET_LINK_SENT)).not.toBeInTheDocument();
    });

    it("on a 429 shows the message and keeps the button off for the Retry-After seconds", async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            server.use(
                http.post(`${API}/auth/password-reset-requests`, () => {
                    const res = apiError(
                        429,
                        "too_many_requests",
                        "Too many attempts. Please wait a few minutes and try again.",
                        "Too Many Requests"
                    );
                    res.headers.set("Retry-After", "3");
                    return res;
                })
            );
            renderWithProviders(<ForgotPasswordPage />, { route: "/auth/forgot-password" });

            await send("jane@example.com");

            expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts.");
            const button = screen.getByRole("button", { name: "Send reset link" });
            expect(button).toBeDisabled();
            expect(screen.getByText("You can try again in 3 s.")).toBeInTheDocument();

            await act(() => vi.advanceTimersByTimeAsync(3000));

            await waitFor(() => expect(button).toBeEnabled());
            expect(screen.queryByText(/You can try again/)).not.toBeInTheDocument();
        } finally {
            vi.useRealTimers();
        }
    });

    it("says the server can't be reached when the network fails", async () => {
        server.use(http.post(`${API}/auth/password-reset-requests`, () => HttpResponse.error()));
        renderWithProviders(<ForgotPasswordPage />, { route: "/auth/forgot-password" });

        await send("jane@example.com");

        expect(await screen.findByRole("alert")).toHaveTextContent(
            "Can't reach the server. Please check your connection and try again."
        );
    });

    it("two submits in the same moment (before React re-renders) still send one request", async () => {
        let calls = 0;
        server.use(
            http.post(`${API}/auth/password-reset-requests`, () => {
                calls += 1;
                return HttpResponse.json({ meta: { message: RESET_LINK_SENT } }, { status: 202 });
            })
        );
        renderWithProviders(<ForgotPasswordPage />, { route: "/auth/forgot-password" });
        await userEvent.setup().type(screen.getByLabelText("Email"), "jane@example.com");

        const form = screen.getByLabelText("Email").closest("form") as HTMLFormElement;
        act(() => {
            fireEvent.submit(form);
            fireEvent.submit(form);
        });

        expect(await screen.findByText(RESET_LINK_SENT)).toBeInTheDocument();
        expect(calls).toBe(1);
    });

    it("sends one request for a double submit (only the newest emailed link works)", async () => {
        let calls = 0;
        server.use(
            http.post(`${API}/auth/password-reset-requests`, async () => {
                calls += 1;
                await delay(50);
                return HttpResponse.json({ meta: { message: RESET_LINK_SENT } }, { status: 202 });
            })
        );
        renderWithProviders(<ForgotPasswordPage />, { route: "/auth/forgot-password" });
        const user = userEvent.setup();
        await user.type(screen.getByLabelText("Email"), "jane@example.com");

        await user.keyboard("{Enter}{Enter}");

        expect(await screen.findByText(RESET_LINK_SENT)).toHaveAttribute("role", "status");
        expect(calls).toBe(1);
    });
});
