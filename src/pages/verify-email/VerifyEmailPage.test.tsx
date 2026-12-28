import { describe, expect, it, vi } from "vitest";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { useLocation } from "react-router-dom";
import VerifyEmailPage, { ALREADY_VERIFIED, SIGN_IN_INSTEAD } from "./VerifyEmailPage";
import { INVALID_LINK } from "../../service/session";
import { API, TEST_VERIFY_TOKEN, apiError, server, setupMswServer } from "../../test/mswServer";
import { authenticated, makeStore, renderWithProviders } from "../../test/render";

// Integration: VerifyEmailPage -> authApi -> axios -> (fake) backend.
setupMswServer();

const LINK = `/verify-email?token=${TEST_VERIFY_TOKEN}`;

/** Prints the address bar's query, so a test can see the token leave it. */
function SearchProbe() {
    return <div data-testid="search">{useLocation().search}</div>;
}

function renderPage(route = LINK, store = makeStore()) {
    return renderWithProviders(
        <>
            <VerifyEmailPage />
            <SearchProbe />
        </>,
        { route, store }
    );
}

/** Counts the verification requests that reach the backend and records the last body. */
function watchVerifications(answer = () => new HttpResponse(null, { status: 204 })) {
    const seen = { calls: 0, body: undefined as unknown };
    server.use(
        http.post(`${API}/auth/email-verifications`, async ({ request }) => {
            seen.calls += 1;
            seen.body = await request.json();
            return answer();
        })
    );
    return seen;
}

describe("Verify email page", () => {
    it("verifies by itself once the page runs, sending the link's token, and says the email is verified", async () => {
        const seen = watchVerifications();
        renderPage();

        expect(await screen.findByText("Your email is verified.")).toHaveAttribute("role", "status");
        expect(seen.calls).toBe(1);
        expect(seen.body).toEqual({ data: { type: "email-verifications", attributes: { token: TEST_VERIFY_TOKEN } } });
    });

    it("shows Verifying your email… while the request runs", async () => {
        watchVerifications();
        server.use(
            http.post(`${API}/auth/email-verifications`, async () => {
                await delay(50);
                return new HttpResponse(null, { status: 204 });
            })
        );
        renderPage();

        expect(screen.getByRole("status")).toHaveTextContent("Verifying your email…");
        expect(await screen.findByText("Your email is verified.")).toBeInTheDocument();
    });

    it("takes the token out of the address bar and keeps any other query", async () => {
        renderPage(`/verify-email?token=${TEST_VERIFY_TOKEN}&lang=en`);

        await waitFor(() => expect(screen.getByTestId("search")).toHaveTextContent(/^\?lang=en$/));
        expect(await screen.findByText("Your email is verified.")).toBeInTheDocument();
    });

    it("offers Sign in after verifying to someone signed out", async () => {
        renderPage();

        await screen.findByText("Your email is verified.");
        expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/login");
        expect(screen.queryByRole("link", { name: "Continue" })).not.toBeInTheDocument();
    });

    it("offers Continue to the home page after verifying to someone signed in", async () => {
        renderPage(LINK, makeStore(authenticated));

        await screen.findByText("Your email is verified.");
        expect(screen.getByRole("link", { name: "Continue" })).toHaveAttribute("href", "/");
        expect(screen.queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();
    });

    it("a used or expired link shows the backend's text and suggests signing in instead, with no retry", async () => {
        renderPage("/verify-email?token=used-token");

        expect(await screen.findByRole("alert")).toHaveTextContent(INVALID_LINK);
        expect(screen.getByText(SIGN_IN_INSTEAD)).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/login");
        expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    });

    it("a dead link opened while signed in says the email is already verified and offers Continue, not Sign in", async () => {
        renderPage("/verify-email?token=used-token", makeStore(authenticated));

        expect(await screen.findByRole("alert")).toHaveTextContent(INVALID_LINK);
        expect(screen.getByText(ALREADY_VERIFIED)).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Continue" })).toHaveAttribute("href", "/");
        expect(screen.queryByText(SIGN_IN_INSTEAD)).not.toBeInTheDocument();
        expect(screen.queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();
    });

    it("opened without a token shows the dead-link text and sends nothing", async () => {
        const seen = watchVerifications();
        renderPage("/verify-email");

        expect(screen.getByRole("alert")).toHaveTextContent(INVALID_LINK);
        expect(screen.getByText(SIGN_IN_INSTEAD)).toBeInTheDocument();
        await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
        expect(seen.calls).toBe(0);
    });

    it("on a network failure says so and Try again sends the same token again", async () => {
        let fail = true;
        const seen = watchVerifications(() => (fail ? HttpResponse.error() : new HttpResponse(null, { status: 204 })));
        renderPage();

        expect(await screen.findByRole("alert")).toHaveTextContent("Can't reach the server.");
        fail = false;
        await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));

        expect(await screen.findByText("Your email is verified.")).toBeInTheDocument();
        expect(seen.calls).toBe(2);
        expect(seen.body).toEqual({ data: { type: "email-verifications", attributes: { token: TEST_VERIFY_TOKEN } } });
    });

    it("on a 429 keeps Try again off for the Retry-After seconds, and the countdown's re-renders send nothing more", async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            let calls = 0;
            server.use(
                http.post(`${API}/auth/email-verifications`, () => {
                    calls += 1;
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

            expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts.");
            const button = screen.getByRole("button", { name: "Try again" });
            expect(button).toBeDisabled();
            expect(screen.getByText("You can try again in 2 s.")).toBeInTheDocument();

            await act(() => vi.advanceTimersByTimeAsync(2000));

            await waitFor(() => expect(button).toBeEnabled());
            expect(calls).toBe(1);
        } finally {
            vi.useRealTimers();
        }
    });
});
