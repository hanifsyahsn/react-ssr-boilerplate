import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router";
import RegisterPage from "./RegisterPage";
import LoginPage from "../login/LoginPage";
import { API, apiError, fieldError, registerAccepted, server, setupMswServer } from "../../test/mswServer";
import { renderWithProviders } from "../../test/render";

// Integration: RegisterPage -> authApi -> axios -> (fake) backend, and the hand-over to the login page.
setupMswServer();

/** The register page with the real login page behind its Sign in links. */
function renderFlow() {
    return renderWithProviders(
        <Routes>
            <Route path="/auth/register" element={<RegisterPage />} />
            <Route path="/auth/login" element={<LoginPage />} />
        </Routes>,
        { route: "/auth/register" }
    );
}

/** Counts the register requests that reach the backend and records the last body. */
function watchRegisters() {
    const seen = { calls: 0, body: undefined as unknown };
    server.use(
        http.post(`${API}/auth/register`, async ({ request }) => {
            seen.calls += 1;
            seen.body = await request.json();
            return registerAccepted();
        })
    );
    return seen;
}

async function fillIn({ name = "Jane Doe", email = "jane@example.com", password = "Passw0rd!" } = {}) {
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Name"), name);
    await user.type(screen.getByLabelText("Email"), email);
    await user.type(screen.getByLabelText("Password"), password);
    await user.click(screen.getByRole("button", { name: "Create account" }));
}

describe("Register page", () => {
    it("is reached from the login page's Create an account link", async () => {
        const { location } = renderWithProviders(<LoginPage />, { route: "/auth/login" });

        await userEvent.setup().click(screen.getByRole("link", { name: "Create an account" }));

        expect(location()).toBe("/auth/register");
    });

    it("sends name, email and password as a users document", async () => {
        const seen = watchRegisters();
        renderFlow();

        await fillIn();

        await waitFor(() => expect(seen.calls).toBe(1));
        expect(seen.body).toEqual({
            data: { type: "users", attributes: { name: "Jane Doe", email: "jane@example.com", password: "Passw0rd!" } },
        });
    });

    it("after a 202 says to check the typed email, without claiming an account was made, and does not sign in", async () => {
        const { store } = renderFlow();

        await fillIn({ email: "  jane@example.com " });

        expect(await screen.findByRole("heading", { name: "Check your email" })).toBeInTheDocument();
        expect(screen.getByRole("status")).toHaveTextContent("We've sent the next step to jane@example.com.");
        expect(
            screen.getByText("After opening the link, or if you already have an account, sign in.")
        ).toBeInTheDocument();
        expect(screen.queryByText(/account created/i)).not.toBeInTheDocument();
        expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
        expect(store.getState().data.auth.status).toBe("UNAUTHENTICATED");
    });

    it("Sign in after Check your email opens the login page with the email already filled in", async () => {
        const { location } = renderFlow();
        await fillIn();
        const user = userEvent.setup();

        await user.click(await screen.findByRole("link", { name: "Sign in" }));

        await waitFor(() => expect(location()).toBe("/auth/login"));
        await waitFor(() => expect(screen.getByLabelText("Email")).toHaveValue("jane@example.com"));
        expect(screen.getByLabelText("Password")).toHaveValue("");
    });

    it("refuses a password under 8 characters before sending anything", async () => {
        const seen = watchRegisters();
        renderFlow();

        await fillIn({ password: "short" });

        const field = screen.getByLabelText("Password");
        expect(field).toHaveAccessibleDescription("Password must be at least 8 characters long.");
        expect(field).toHaveAttribute("aria-invalid", "true");
        expect(seen.calls).toBe(0);
    });

    it("an error that names no field goes to the alert and keeps the form (a backend that still answers 409)", async () => {
        server.use(
            http.post(`${API}/auth/register`, () =>
                apiError(409, "conflict", "That email is already registered.", "Conflict")
            )
        );
        renderFlow();

        await fillIn();

        expect(await screen.findByRole("alert")).toHaveTextContent("That email is already registered.");
        expect(screen.getByLabelText("Email")).not.toHaveAttribute("aria-invalid");
        expect(screen.getByLabelText("Name")).toHaveValue("Jane Doe");
        expect(screen.queryByRole("heading", { name: "Check your email" })).not.toBeInTheDocument();
    });

    it("shows each field's validation message under that field (a .test email, a blank name)", async () => {
        server.use(
            http.post(`${API}/auth/register`, () =>
                HttpResponse.json(
                    {
                        errors: [
                            {
                                status: "422",
                                code: "unprocessable_entity",
                                title: "Unprocessable Entity",
                                detail: "Name cannot be blank.",
                                source: { pointer: "/data/attributes/name" },
                            },
                            {
                                status: "422",
                                code: "unprocessable_entity",
                                title: "Unprocessable Entity",
                                detail: "This email can't be used to register.",
                                source: { pointer: "/data/attributes/email" },
                            },
                        ],
                    },
                    { status: 422 }
                )
            )
        );
        renderFlow();

        await fillIn({ name: "   ", email: "qa@example.test" });

        await waitFor(() =>
            expect(screen.getByLabelText("Email")).toHaveAccessibleDescription("This email can't be used to register.")
        );
        expect(screen.getByLabelText("Name")).toHaveAccessibleDescription("Name cannot be blank.");
        expect(screen.getByLabelText("Password")).toHaveAccessibleDescription("At least 8 characters.");
    });

    it("shows the server's password message under the password field", async () => {
        server.use(
            http.post(`${API}/auth/register`, () =>
                fieldError("password", "Password contains a character that isn't allowed.")
            )
        );
        renderFlow();

        await fillIn();

        await waitFor(() =>
            expect(screen.getByLabelText("Password")).toHaveAccessibleDescription(
                "Password contains a character that isn't allowed."
            )
        );
    });

    it("on a 429 shows the message and keeps the button off for the Retry-After seconds", async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            server.use(
                http.post(`${API}/auth/register`, () => {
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
            renderFlow();

            await fillIn();

            expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts.");
            const button = screen.getByRole("button", { name: "Create account" });
            expect(button).toBeDisabled();
            expect(screen.getByText("You can try again in 2 s.")).toBeInTheDocument();

            await act(() => vi.advanceTimersByTimeAsync(2000));

            await waitFor(() => expect(button).toBeEnabled());
        } finally {
            vi.useRealTimers();
        }
    });

    it("says the server can't be reached when the network fails", async () => {
        server.use(http.post(`${API}/auth/register`, () => HttpResponse.error()));
        renderFlow();

        await fillIn();

        expect(await screen.findByRole("alert")).toHaveTextContent(
            "Can't reach the server. Please check your connection and try again."
        );
    });

    it("two submits in the same moment (before React re-renders) still send one request", async () => {
        const seen = watchRegisters();
        renderFlow();
        const user = userEvent.setup();
        await user.type(screen.getByLabelText("Name"), "Jane Doe");
        await user.type(screen.getByLabelText("Email"), "jane@example.com");
        await user.type(screen.getByLabelText("Password"), "Passw0rd!");

        const form = screen.getByLabelText("Name").closest("form") as HTMLFormElement;
        act(() => {
            fireEvent.submit(form);
            fireEvent.submit(form);
        });

        expect(await screen.findByRole("heading", { name: "Check your email" })).toBeInTheDocument();
        expect(seen.calls).toBe(1);
    });

    it("the password field is masked, has the show / hide button and new-password autocomplete (AD-24)", async () => {
        renderFlow();
        const field = screen.getByLabelText("Password");

        expect(field).toHaveAttribute("type", "password");
        expect(field).toHaveAttribute("autocomplete", "new-password");
        await userEvent.setup().click(screen.getByRole("button", { name: "Show password" }));
        expect(field).toHaveAttribute("type", "text");
    });

    it("links back to sign in for someone who already has an account", () => {
        renderFlow();

        expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/login");
    });
});
