import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import LoginPage from "./LoginPage";
import { AuthEnums } from "../../enums/auth";
import { API, server, setupMswServer, userDocument } from "../../test/mswServer";
import { TEST_USER, makeStore, renderWithProviders } from "../../test/render";

// Integration: LoginPage -> loginThunk -> authApi -> axios -> (fake) backend.
setupMswServer();

async function submit(email: string, password: string) {
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Email"), email);
    await user.type(screen.getByLabelText("Password"), password);
    await user.click(screen.getByRole("button", { name: "Log in" }));
}

describe("Login page", () => {
    it("shows the form with the demo credentials hint and no error", () => {
        renderWithProviders(<LoginPage />, { route: "/auth/login" });
        expect(screen.getByRole("heading", { name: "Login" })).toBeInTheDocument();
        expect(screen.getByText(/demo@example.com \/ password123/)).toBeInTheDocument();
        expect(screen.getByLabelText("Email")).toBeRequired();
        expect(screen.getByLabelText("Password")).toHaveAttribute("type", "password");
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("logs in with valid credentials, stores the user and goes to the home page", async () => {
        const { store, location } = renderWithProviders(<LoginPage />, { route: "/auth/login" });

        await submit("demo@example.com", "password123");

        await waitFor(() => expect(location()).toBe("/"));
        expect(store.getState().data.auth).toEqual({ user: TEST_USER, status: AuthEnums.AUTHENTICATED });
    });

    it("shows the API error and stays on the login page with wrong credentials", async () => {
        const { store, location } = renderWithProviders(<LoginPage />, { route: "/auth/login" });

        await submit("demo@example.com", "wrong");

        expect(await screen.findByRole("alert")).toHaveTextContent("The email or password is incorrect.");
        expect(location()).toBe("/auth/login");
        expect(store.getState().data.auth.status).toBe(AuthEnums.UNAUTHENTICATED);
    });

    it("a revealed password is masked on Log in and stays masked once the login error shows, with what was typed kept for a retry", async () => {
        renderWithProviders(<LoginPage />, { route: "/auth/login" });
        const user = userEvent.setup();
        await user.type(screen.getByLabelText("Email"), "demo@example.com");
        await user.type(screen.getByLabelText("Password"), "wrong");
        await user.click(screen.getByRole("button", { name: "Show password" }));
        expect(screen.getByLabelText("Password")).toHaveAttribute("type", "text");

        await user.click(screen.getByRole("button", { name: "Log in" }));

        expect(await screen.findByRole("alert")).toHaveTextContent("The email or password is incorrect.");
        expect(screen.getByLabelText("Password")).toHaveAttribute("type", "password");
        expect(screen.getByLabelText("Password")).toHaveValue("wrong");
    });

    it("masks a revealed password again when the browser blocks the submit because the email is empty", async () => {
        const { location } = renderWithProviders(<LoginPage />, { route: "/auth/login" });
        const user = userEvent.setup();
        await user.type(screen.getByLabelText("Password"), "password123");
        await user.click(screen.getByRole("button", { name: "Show password" }));
        expect(screen.getByLabelText("Password")).toHaveAttribute("type", "text");

        await user.click(screen.getByRole("button", { name: "Log in" }));

        expect(screen.getByLabelText("Password")).toHaveAttribute("type", "password");
        expect(location()).toBe("/auth/login");
    });

    it("shows the loading overlay while the login request is in flight, then hides it", async () => {
        server.use(
            http.post(`${API}/auth/login`, async () => {
                await delay(50);
                return HttpResponse.json(userDocument());
            })
        );
        const { location } = renderWithProviders(<LoginPage />, { route: "/auth/login" });

        await submit("demo@example.com", "password123");

        expect(await screen.findByRole("status")).toHaveTextContent("Loading…");
        await waitFor(() => expect(location()).toBe("/"));
        expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("tells a user whose account was deactivated why they were logged out", () => {
        renderWithProviders(<LoginPage />, {
            route: "/auth/login",
            store: makeStore({ authNotice: "Your account is no longer active." }),
        });
        expect(screen.getByRole("alert")).toHaveTextContent("Your account is no longer active.");
    });

    it("replaces the logged-out notice with the login error when the next attempt fails", async () => {
        renderWithProviders(<LoginPage />, {
            route: "/auth/login",
            store: makeStore({ authNotice: "Your account is no longer active." }),
        });

        await submit("demo@example.com", "wrong");

        expect(await screen.findByRole("alert")).toHaveTextContent("The email or password is incorrect.");
        expect(screen.queryByText("Your account is no longer active.")).not.toBeInTheDocument();
    });

    it("does not bring the old logged-out notice back when the user tries again after a failed attempt", async () => {
        renderWithProviders(<LoginPage />, {
            route: "/auth/login",
            store: makeStore({ authNotice: "Your account is no longer active." }),
        });
        await submit("demo@example.com", "wrong");
        expect(await screen.findByRole("alert")).toHaveTextContent("The email or password is incorrect.");

        server.use(
            http.post(`${API}/auth/login`, async () => {
                await delay(100);
                return HttpResponse.json(userDocument());
            })
        );
        const user = userEvent.setup();
        await user.clear(screen.getByLabelText("Password"));
        await user.type(screen.getByLabelText("Password"), "password123");
        await user.click(screen.getByRole("button", { name: "Log in" }));

        // While the second request runs, the error is cleared and nothing old shows instead.
        expect(screen.queryByText("Your account is no longer active.")).not.toBeInTheDocument();
    });

    it("clears the previous error when the user tries again", async () => {
        server.use(
            http.post(`${API}/auth/login`, async ({ request }) => {
                const body = (await request.json()) as { data: { attributes: { password: string } } };
                if (body.data.attributes.password === "wrong") {
                    return HttpResponse.json(
                        { errors: [{ status: "401", code: "unauthorized", title: "Unauthorized", detail: "The email or password is incorrect." }] },
                        { status: 401 }
                    );
                }
                await delay(50);
                return HttpResponse.json(userDocument());
            })
        );
        renderWithProviders(<LoginPage />, { route: "/auth/login" });
        await submit("demo@example.com", "wrong");
        expect(await screen.findByRole("alert")).toBeInTheDocument();

        const user = userEvent.setup();
        await user.clear(screen.getByLabelText("Password"));
        await user.type(screen.getByLabelText("Password"), "password123");
        await user.click(screen.getByRole("button", { name: "Log in" }));

        await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    });
});
