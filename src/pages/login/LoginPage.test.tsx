import { describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import LoginPage from "./LoginPage";
import { AuthEnums } from "../../enums/auth";
import { PASSWORD_RESET_NOTICE } from "../../service/session";
import {
    API,
    TEST_CHALLENGE_TOKEN,
    TEST_LOGIN_CODE,
    apiError,
    challengeDocument,
    challengeResponse,
    server,
    setupMswServer,
    userDocument,
} from "../../test/mswServer";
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
        renderWithProviders(<LoginPage />, { route: "/auth/login", runtimeConfig: { mockAuth: true } });
        expect(screen.getByRole("heading", { name: "Login" })).toBeInTheDocument();
        expect(screen.getByText(/demo@example.com \/ password123/)).toBeInTheDocument();
        expect(screen.getByLabelText("Email")).toBeRequired();
        expect(screen.getByLabelText("Password")).toHaveAttribute("type", "password");
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("shows no demo credentials against a real backend (MOCK_AUTH off)", () => {
        renderWithProviders(<LoginPage />, { route: "/auth/login" });
        expect(screen.getByRole("heading", { name: "Login" })).toBeInTheDocument();
        expect(screen.queryByText(/Demo credentials/)).toBeNull();
    });

    it("logs in on a backend without the email code (200 to the password): stores the user and goes home at once", async () => {
        server.use(http.post(`${API}/auth/login`, () => HttpResponse.json(userDocument())));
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
        // The answer waits until the test has seen the overlay: a fixed delay raced the test under load.
        let answer: () => void = () => {};
        const answered = new Promise<void>((resolve) => {
            answer = resolve;
        });
        server.use(
            http.post(`${API}/auth/login`, async () => {
                await answered;
                return HttpResponse.json(userDocument());
            })
        );
        const { location } = renderWithProviders(<LoginPage />, { route: "/auth/login" });

        await submit("demo@example.com", "password123");

        expect(await screen.findByRole("status")).toHaveTextContent("Loading…");
        answer();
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

    it("after a password reset says so as information, not as an error", () => {
        renderWithProviders(<LoginPage />, {
            route: "/auth/login?reason=password_reset",
            store: makeStore({ authNotice: PASSWORD_RESET_NOTICE }),
        });
        expect(screen.getByText(PASSWORD_RESET_NOTICE)).toHaveAttribute("role", "status");
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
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
                        {
                            errors: [
                                {
                                    status: "401",
                                    code: "unauthorized",
                                    title: "Unauthorized",
                                    detail: "The email or password is incorrect.",
                                },
                            ],
                        },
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

// AD-26: the backend answers a right password with 202 + a challenge; the emailed code signs in.
describe("Login page: the email code step (AD-26)", () => {
    const CODE_STEP = "Enter your sign-in code";

    async function toCodeStep(options?: Parameters<typeof challengeDocument>[0]) {
        if (options) server.use(http.post(`${API}/auth/login`, () => challengeResponse(options)));
        const rendered = renderWithProviders(<LoginPage />, { route: "/auth/login" });
        await submit("demo@example.com", "password123");
        await screen.findByRole("heading", { name: CODE_STEP });
        return rendered;
    }

    async function typeCode(code: string) {
        const user = userEvent.setup();
        await user.type(screen.getByLabelText("Sign-in code"), code);
        await user.click(screen.getByRole("button", { name: "Verify" }));
    }

    it("shows the sign-in code in the monospace font (fonts.md: font-mono)", async () => {
        await toCodeStep();

        expect(screen.getByLabelText("Sign-in code")).toHaveClass("font-mono");
    });

    it("a right password shows the code step, where the code went, and doesn't sign in yet", async () => {
        const { store, location } = await toCodeStep();

        expect(screen.getByText("d***@example.com")).toBeInTheDocument();
        expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
        expect(screen.getByLabelText("Sign-in code")).toHaveFocus();
        expect(screen.getByLabelText("Sign-in code")).toHaveAttribute("autocomplete", "one-time-code");
        expect(location()).toBe("/auth/login");
        expect(store.getState().data.auth).toEqual({ user: null, status: AuthEnums.UNAUTHENTICATED });
    });

    it("the right code signs the user in and goes to the home page", async () => {
        const { store, location } = await toCodeStep();

        await typeCode(TEST_LOGIN_CODE);

        await waitFor(() => expect(location()).toBe("/"));
        expect(store.getState().data.auth).toEqual({ user: TEST_USER, status: AuthEnums.AUTHENTICATED });
        expect(store.getState().data.loginChallenge).toBeNull();
    });

    it("sends the code as the 6-digit string typed, leading zeros kept", async () => {
        let sent: unknown;
        server.use(
            http.post(`${API}/auth/login-otp-verifications`, async ({ request }) => {
                sent = ((await request.json()) as { data: { attributes: unknown } }).data.attributes;
                return HttpResponse.json(userDocument());
            })
        );
        const { location } = await toCodeStep();

        await typeCode("042917");

        await waitFor(() => expect(location()).toBe("/"));
        expect(sent).toEqual({ challenge_token: TEST_CHALLENGE_TOKEN, code: "042917" });
    });

    it.each([" 123456", "123 456", "123-456", "123456 "])(
        "a pasted code with spaces or a separator (%j) keeps all 6 digits",
        async (pasted) => {
            await toCodeStep();
            const user = userEvent.setup();
            await user.click(screen.getByLabelText("Sign-in code"));
            await user.paste(pasted);
            expect(screen.getByLabelText("Sign-in code")).toHaveValue("123456");
        }
    );

    it("the code field keeps digits only, at most 6", async () => {
        await toCodeStep();
        await userEvent.setup().type(screen.getByLabelText("Sign-in code"), "12a3-4 5678");
        expect(screen.getByLabelText("Sign-in code")).toHaveValue("123456");
    });

    it("a wrong code shows the backend's message, empties the field and stays on the code step for another try", async () => {
        const { location } = await toCodeStep();

        await typeCode("000000");

        expect(await screen.findByRole("alert")).toHaveTextContent("That code is incorrect.");
        expect(screen.getByRole("heading", { name: CODE_STEP })).toBeInTheDocument();
        expect(screen.getByLabelText("Sign-in code")).toHaveValue("");
        expect(screen.getByLabelText("Sign-in code")).toHaveFocus();
        expect(location()).toBe("/auth/login");

        await typeCode(TEST_LOGIN_CODE);
        await waitFor(() => expect(location()).toBe("/"));
    });

    it("a dead challenge (`invalid_challenge`) goes back to the password step with the backend's message, email kept", async () => {
        server.use(
            http.post(`${API}/auth/login-otp-verifications`, () =>
                apiError(
                    422,
                    "invalid_challenge",
                    "Too many wrong codes. Please sign in again.",
                    "Unprocessable Entity"
                )
            )
        );
        const { store } = await toCodeStep();

        await typeCode("000000");

        expect(await screen.findByRole("alert")).toHaveTextContent("Too many wrong codes. Please sign in again.");
        expect(screen.getByLabelText("Email")).toHaveValue("demo@example.com");
        expect(screen.getByLabelText("Password")).toHaveValue("");
        expect(store.getState().data.loginChallenge).toBeNull();
    });

    it("an account deactivated meanwhile (`account_inactive`) goes back to the login screen and says why", async () => {
        server.use(
            http.post(`${API}/auth/login-otp-verifications`, () =>
                apiError(401, "account_inactive", "Your account is no longer active.")
            )
        );
        const { store, location } = await toCodeStep();

        await typeCode(TEST_LOGIN_CODE);

        expect(await screen.findByRole("alert")).toHaveTextContent("Your account is no longer active.");
        expect(screen.getByRole("button", { name: "Log in" })).toBeInTheDocument();
        expect(location()).toBe("/auth/login");
        expect(store.getState().data.auth.status).toBe(AuthEnums.UNAUTHENTICATED);
    });

    it("a 429 shows the message and keeps Verify off until Retry-After has passed", async () => {
        server.use(
            http.post(`${API}/auth/login-otp-verifications`, () =>
                HttpResponse.json(
                    {
                        errors: [
                            {
                                status: "429",
                                code: "too_many_requests",
                                title: "Too Many Requests",
                                detail: "Too many wrong codes. Please wait a few minutes and try again.",
                            },
                        ],
                    },
                    { status: 429, headers: { "Retry-After": "1" } }
                )
            )
        );
        await toCodeStep();

        await typeCode(TEST_LOGIN_CODE);

        expect(await screen.findByRole("alert")).toHaveTextContent("Too many wrong codes.");
        expect(screen.getByRole("button", { name: "Verify" })).toBeDisabled();
        expect(screen.getByText("You can try again in 1 s.")).toBeInTheDocument();
        await waitFor(() => expect(screen.getByRole("button", { name: "Verify" })).toBeEnabled(), { timeout: 2500 });
    });

    it("a code that has run out (`expires_at` passed) goes back to the password step and says the sign-in expired", async () => {
        const { store } = renderWithProviders(<LoginPage />, { route: "/auth/login" });
        server.use(http.post(`${API}/auth/login`, () => challengeResponse({ expiresInMs: -1000 })));

        await submit("demo@example.com", "password123");

        expect(await screen.findByRole("alert")).toHaveTextContent("This sign-in has expired. Please sign in again.");
        expect(screen.getByRole("button", { name: "Log in" })).toBeInTheDocument();
        expect(store.getState().data.loginChallenge).toBeNull();
    });

    it("the code step goes back to the password step once `expires_at` passes while the user waits", async () => {
        await toCodeStep({ expiresInMs: 1200 });

        expect(await screen.findByRole("button", { name: "Log in" }, { timeout: 3000 })).toBeInTheDocument();
        expect(screen.getByRole("alert")).toHaveTextContent("This sign-in has expired. Please sign in again.");
    });

    it("'Send a new code' is off until `resend_available_at`, with the seconds left shown", async () => {
        await toCodeStep({ resendInMs: 60 * 1000 });

        expect(screen.getByRole("button", { name: "Send a new code" })).toBeDisabled();
        expect(screen.getByText(/Available in (59|60) s/)).toBeInTheDocument();
    });

    it("'Send a new code' turns on by itself once `resend_available_at` passes", async () => {
        await toCodeStep({ resendInMs: 1200 });
        expect(screen.getByRole("button", { name: "Send a new code" })).toBeDisabled();
        await waitFor(() => expect(screen.getByRole("button", { name: "Send a new code" })).toBeEnabled(), {
            timeout: 3000,
        });
    });

    it("sending a new code says where it went and takes the backend's new times (off again for 60 s)", async () => {
        let resent = 0;
        server.use(
            http.post(`${API}/auth/login-otp-resends`, () => {
                resent += 1;
                return HttpResponse.json(challengeDocument({ resendsLeft: 2, resendInMs: 60 * 1000 }));
            })
        );
        const { store } = await toCodeStep({ resendInMs: 0 });

        await userEvent.setup().click(screen.getByRole("button", { name: "Send a new code" }));

        expect(await screen.findByText("We sent a new code to d***@example.com.")).toBeInTheDocument();
        expect(resent).toBe(1);
        expect(store.getState().data.loginChallenge?.resendsLeft).toBe(2);
        expect(screen.getByRole("button", { name: "Send a new code" })).toBeDisabled();
    });

    it("offers no 'Send a new code' when no resends are left", async () => {
        await toCodeStep({ resendsLeft: 0, resendInMs: 0 });
        expect(screen.queryByRole("button", { name: "Send a new code" })).not.toBeInTheDocument();
    });

    it("`resend_limit_reached` shows the message, hides 'Send a new code' and keeps the code step (the last code still works)", async () => {
        server.use(
            http.post(`${API}/auth/login-otp-resends`, () =>
                apiError(
                    422,
                    "resend_limit_reached",
                    "No more codes can be sent for this sign-in. Please sign in again.",
                    "Unprocessable Entity"
                )
            )
        );
        const { location } = await toCodeStep({ resendInMs: 0 });

        await userEvent.setup().click(screen.getByRole("button", { name: "Send a new code" }));

        expect(await screen.findByRole("alert")).toHaveTextContent("No more codes can be sent");
        expect(screen.queryByRole("button", { name: "Send a new code" })).not.toBeInTheDocument();
        await typeCode(TEST_LOGIN_CODE);
        await waitFor(() => expect(location()).toBe("/"));
    });

    it("a resend 429 keeps 'Send a new code' off until Retry-After has passed", async () => {
        server.use(
            http.post(`${API}/auth/login-otp-resends`, () =>
                HttpResponse.json(
                    {
                        errors: [
                            {
                                status: "429",
                                code: "too_many_requests",
                                title: "Too Many Requests",
                                detail: "Please wait a moment before asking for a new code.",
                            },
                        ],
                    },
                    { status: 429, headers: { "Retry-After": "30" } }
                )
            )
        );
        await toCodeStep({ resendInMs: 0 });

        await userEvent.setup().click(screen.getByRole("button", { name: "Send a new code" }));

        expect(await screen.findByRole("alert")).toHaveTextContent(
            "Please wait a moment before asking for a new code."
        );
        expect(screen.getByRole("button", { name: "Send a new code" })).toBeDisabled();
        expect(screen.getByText(/Available in (29|30) s/)).toBeInTheDocument();
    });

    it("a resend for a dead challenge (`invalid_challenge`) goes back to the password step", async () => {
        server.use(
            http.post(`${API}/auth/login-otp-resends`, () =>
                apiError(
                    422,
                    "invalid_challenge",
                    "This sign-in has expired. Please sign in again.",
                    "Unprocessable Entity"
                )
            )
        );
        await toCodeStep({ resendInMs: 0 });

        await userEvent.setup().click(screen.getByRole("button", { name: "Send a new code" }));

        expect(await screen.findByRole("alert")).toHaveTextContent("This sign-in has expired.");
        expect(screen.getByRole("button", { name: "Log in" })).toBeInTheDocument();
    });

    it("'Use a different account' goes back to the empty password step and drops the pending login", async () => {
        const { store } = await toCodeStep();

        await userEvent.setup().click(screen.getByRole("button", { name: "Use a different account" }));

        expect(screen.getByRole("button", { name: "Log in" })).toBeInTheDocument();
        expect(screen.getByLabelText("Email")).toHaveValue("demo@example.com");
        expect(screen.getByLabelText("Password")).toHaveValue("");
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(store.getState().data.loginChallenge).toBeNull();
    });

    it("'Use a different account' doesn't bring back the notice of the session that ended before this login", async () => {
        renderWithProviders(<LoginPage />, {
            route: "/auth/login",
            store: makeStore({ authNotice: "Your account is no longer active." }),
        });
        await submit("demo@example.com", "password123");
        await screen.findByRole("heading", { name: CODE_STEP });

        await userEvent.setup().click(screen.getByRole("button", { name: "Use a different account" }));

        expect(screen.getByRole("button", { name: "Log in" })).toBeInTheDocument();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("a new code that arrives after the old one ran out shows the code step with only the 'sent' message", async () => {
        server.use(
            http.post(`${API}/auth/login-otp-resends`, async () => {
                await delay(1500);
                return HttpResponse.json(challengeDocument({ resendsLeft: 2 }));
            })
        );
        await toCodeStep({ expiresInMs: 1000, resendInMs: 0 });

        await userEvent.setup().click(screen.getByRole("button", { name: "Send a new code" }));

        expect(
            await screen.findByText("We sent a new code to d***@example.com.", {}, { timeout: 3000 })
        ).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: CODE_STEP })).toBeInTheDocument();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("keeps the challenge token in memory only: never in storage, a cookie or the URL", async () => {
        const { location } = await toCodeStep();

        const stored = [
            ...Object.values({ ...window.localStorage }),
            ...Object.values({ ...window.sessionStorage }),
            document.cookie,
            window.location.href,
            location(),
        ].join(" ");
        expect(stored).not.toContain(TEST_CHALLENGE_TOKEN);
    });
});

// AD-26 review R1: the loading overlay stops clicks, not keys. One request at a time.
describe("Login page: one auth request at a time", () => {
    function counting(path: string, answer: () => Response | Promise<Response>) {
        const counter = { calls: 0 };
        server.use(
            http.post(`${API}${path}`, async () => {
                counter.calls += 1;
                await delay(200);
                return answer();
            })
        );
        return counter;
    }

    it("Enter pressed twice on the password step sends one login (one email, one challenge)", async () => {
        const logins = counting("/auth/login", () => challengeResponse());
        renderWithProviders(<LoginPage />, { route: "/auth/login" });
        const user = userEvent.setup();
        await user.type(screen.getByLabelText("Email"), "demo@example.com");
        await user.type(screen.getByLabelText("Password"), "password123{Enter}{Enter}");

        expect(screen.getByRole("button", { name: "Log in" })).toBeDisabled();
        await screen.findByRole("heading", { name: "Enter your sign-in code" });
        expect(logins.calls).toBe(1);
    });

    it("two submits in the same moment (before React re-renders) still send one verification", async () => {
        const verifications = counting("/auth/login-otp-verifications", () => HttpResponse.json(userDocument()));
        const { location } = renderWithProviders(<LoginPage />, { route: "/auth/login" });
        await submit("demo@example.com", "password123");
        await screen.findByRole("heading", { name: "Enter your sign-in code" });
        await userEvent.setup().type(screen.getByLabelText("Sign-in code"), TEST_LOGIN_CODE);

        const form = screen.getByLabelText("Sign-in code").closest("form") as HTMLFormElement;
        act(() => {
            fireEvent.submit(form);
            fireEvent.submit(form);
        });

        await waitFor(() => expect(location()).toBe("/"));
        expect(verifications.calls).toBe(1);
    });

    it("Enter pressed twice on the code step spends one try, and Verify and the other buttons are off meanwhile", async () => {
        const verifications = counting("/auth/login-otp-verifications", () =>
            apiError(422, "wrong_code", "That code is incorrect.", "Unprocessable Entity")
        );
        server.use(http.post(`${API}/auth/login`, () => challengeResponse({ resendInMs: 0 })));
        renderWithProviders(<LoginPage />, { route: "/auth/login" });
        await submit("demo@example.com", "password123");
        await screen.findByRole("heading", { name: "Enter your sign-in code" });

        await userEvent.setup().type(screen.getByLabelText("Sign-in code"), "000000{Enter}{Enter}");

        expect(screen.getByRole("button", { name: "Verify" })).toBeDisabled();
        expect(screen.getByRole("button", { name: "Send a new code" })).toBeDisabled();
        expect(screen.getByRole("button", { name: "Use a different account" })).toBeDisabled();
        expect(await screen.findByRole("alert")).toHaveTextContent("That code is incorrect.");
        expect(verifications.calls).toBe(1);
        expect(screen.getByRole("button", { name: "Verify" })).toBeEnabled();
    });

    it("'Send a new code' pressed twice from the keyboard sends one code and shows no wait error", async () => {
        const resends = counting("/auth/login-otp-resends", () =>
            HttpResponse.json(challengeDocument({ resendsLeft: 2 }))
        );
        server.use(http.post(`${API}/auth/login`, () => challengeResponse({ resendInMs: 0 })));
        renderWithProviders(<LoginPage />, { route: "/auth/login" });
        await submit("demo@example.com", "password123");
        await screen.findByRole("heading", { name: "Enter your sign-in code" });

        screen.getByRole("button", { name: "Send a new code" }).focus();
        await userEvent.setup().keyboard("{Enter}{Enter}");

        expect(await screen.findByText("We sent a new code to d***@example.com.")).toBeInTheDocument();
        expect(resends.calls).toBe(1);
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
});

describe("Login page: back to the page asked for (next)", () => {
    /** Signs in through both steps from the login page at `route`. */
    async function signInFrom(route: string) {
        const rendered = renderWithProviders(<LoginPage />, { route });
        await submit("demo@example.com", "password123");
        const user = userEvent.setup();
        await user.type(await screen.findByLabelText("Sign-in code"), TEST_LOGIN_CODE);
        await user.click(screen.getByRole("button", { name: "Verify" }));
        return rendered;
    }

    it("the right code goes back to the page in next, with its query", async () => {
        const { store, location, search } = await signInFrom(
            `/auth/login?next=${encodeURIComponent("/account/devices?tab=2")}`
        );

        await waitFor(() => expect(location()).toBe("/account/devices"));
        expect(search()).toBe("?tab=2");
        expect(store.getState().data.auth.status).toBe(AuthEnums.AUTHENTICATED);
    });

    it("a one-step login (200 to the password) goes back to next too", async () => {
        server.use(http.post(`${API}/auth/login`, () => HttpResponse.json(userDocument())));
        const { location } = renderWithProviders(<LoginPage />, { route: "/auth/login?next=%2Faccount%2Fpassword" });

        await submit("demo@example.com", "password123");

        await waitFor(() => expect(location()).toBe("/account/password"));
    });

    it.each([
        ["another site", "https://evil.example/account"],
        ["a protocol-relative host", "//evil.example"],
        // AD-37: the full list is in loginNext.test.ts.
        ["a backslash host", "/\\evil.example"],
        ["a tab hiding a second slash", "/\t/evil.example"],
        ["a tab before a protocol-relative host", "\t//evil.example"],
        ["an encoded tab hiding a second slash", "/%09/evil.example"],
        ["an API path", "/api/me"],
        ["another auth page", "/auth/register"],
    ])("goes home instead of %s", async (_what, next) => {
        const { location, search } = await signInFrom(`/auth/login?next=${encodeURIComponent(next)}`);

        await waitFor(() => expect(location()).toBe("/"));
        expect(search()).toBe("");
    });

    it("keeps next through a wrong password", async () => {
        const { location } = renderWithProviders(<LoginPage />, { route: "/auth/login?next=%2Faccount%2Fdevices" });
        await submit("demo@example.com", "wrong");
        await screen.findByRole("alert");
        const user = userEvent.setup();
        await user.clear(screen.getByLabelText("Password"));
        await user.type(screen.getByLabelText("Password"), "password123");
        await user.click(screen.getByRole("button", { name: "Log in" }));
        await user.type(await screen.findByLabelText("Sign-in code"), TEST_LOGIN_CODE);
        await user.click(screen.getByRole("button", { name: "Verify" }));

        await waitFor(() => expect(location()).toBe("/account/devices"));
    });
});

describe("Login page: Remember this device (trust_device)", () => {
    const CODE_STEP = "Enter your sign-in code";
    const HINT = "Stay signed in here until you log out. Don't use on a shared computer.";

    /** Records what the login and code requests sent, and answers like a backend with the email code. */
    function recordRequests() {
        const sent: { login: unknown[]; verify: unknown[] } = { login: [], verify: [] };
        server.use(
            http.post(`${API}/auth/login`, async ({ request }) => {
                sent.login.push(((await request.json()) as { data: { attributes: unknown } }).data.attributes);
                return challengeResponse();
            }),
            http.post(`${API}/auth/login-otp-verifications`, async ({ request }) => {
                sent.verify.push(((await request.json()) as { data: { attributes: unknown } }).data.attributes);
                return HttpResponse.json(userDocument());
            })
        );
        return sent;
    }

    it("offers the box on the password step, unticked, with its hint", () => {
        renderWithProviders(<LoginPage />, { route: "/auth/login" });

        const box = screen.getByRole("checkbox", { name: "Remember this device" });
        expect(box).not.toBeChecked();
        expect(box).toHaveAccessibleDescription(HINT);
    });

    it("left unticked, the login doesn't ask to remember the device", async () => {
        const sent = recordRequests();
        renderWithProviders(<LoginPage />, { route: "/auth/login" });

        await submit("demo@example.com", "password123");

        await screen.findByRole("heading", { name: CODE_STEP });
        expect(sent.login).toEqual([{ email: "demo@example.com", password: "password123" }]);
    });

    it("ticked, the login sends trust_device true; the code step has no box and sends only the code", async () => {
        const sent = recordRequests();
        const { location } = renderWithProviders(<LoginPage />, { route: "/auth/login" });
        const user = userEvent.setup();

        await user.click(screen.getByRole("checkbox", { name: "Remember this device" }));
        await submit("demo@example.com", "password123");
        await screen.findByRole("heading", { name: CODE_STEP });
        expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
        await user.type(screen.getByLabelText("Sign-in code"), TEST_LOGIN_CODE);
        await user.click(screen.getByRole("button", { name: "Verify" }));

        await waitFor(() => expect(location()).toBe("/"));
        expect(sent.login).toEqual([{ email: "demo@example.com", password: "password123", trust_device: true }]);
        expect(sent.verify).toEqual([{ challenge_token: TEST_CHALLENGE_TOKEN, code: TEST_LOGIN_CODE }]);
    });

    it("ticked then unticked again, the login doesn't ask to remember the device", async () => {
        const sent = recordRequests();
        renderWithProviders(<LoginPage />, { route: "/auth/login" });
        const user = userEvent.setup();

        await user.click(screen.getByRole("checkbox", { name: "Remember this device" }));
        await user.click(screen.getByRole("checkbox", { name: "Remember this device" }));
        await submit("demo@example.com", "password123");

        await screen.findByRole("heading", { name: CODE_STEP });
        expect(sent.login).toEqual([{ email: "demo@example.com", password: "password123" }]);
    });

    it("keeps the choice when the password step comes back ('Use a different account')", async () => {
        const sent = recordRequests();
        renderWithProviders(<LoginPage />, { route: "/auth/login" });
        const user = userEvent.setup();

        await user.click(screen.getByRole("checkbox", { name: "Remember this device" }));
        await submit("demo@example.com", "password123");
        await screen.findByRole("heading", { name: CODE_STEP });
        await user.click(screen.getByRole("button", { name: "Use a different account" }));

        expect(screen.getByRole("checkbox", { name: "Remember this device" })).toBeChecked();
        await user.type(screen.getByLabelText("Password"), "password123");
        await user.click(screen.getByRole("button", { name: "Log in" }));
        await screen.findByRole("heading", { name: CODE_STEP });
        expect(sent.login).toEqual([
            { email: "demo@example.com", password: "password123", trust_device: true },
            { email: "demo@example.com", password: "password123", trust_device: true },
        ]);
    });
});
