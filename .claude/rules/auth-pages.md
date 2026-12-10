---
paths:
  - "src/pages/login/**"
  - "src/pages/forgot-password/**"
  - "src/pages/reset-password/**"
  - "src/pages/register/**"
  - "src/pages/verify-email/**"
  - "src/pages/change-password/**"
  - "src/service/authApi*.ts"
  - "src/service/newPassword*.ts"
  - "src/service/session.ts"
  - "src/hooks/**"
  - "src/server/mockAuth.ts"
  - "src/server/authRoutes*.ts"
  - "src/test/mswServer.ts"
---
# Auth pages (beyond login)

Generic pages following the Go backend boilerplate's contract (BE `docs/API.md`, copy in `docs/review/be-API.md`); a derived app's own cases are its own work. Built one at a time, each with an AD-23 round. Order (owner, 2026-12-09): forgot + reset password (done 1.0.3), sign up + email verification (done 1.0.4), change password (done 1.0.5), device list, `trust_device` on login step 2 (also fixes the mock's demo-credentials hint, shown even against a real backend). Login itself: `login-otp.md`.

## Shared pieces

- **Emailed one-time links** (`/reset-password`, `/verify-email`): `src/hooks/useOneTimeToken.ts` reads `?token` once on the first render (same on server and client, so hydration agrees), keeps it in memory, and `navigate(..., { replace: true })` drops it from the address bar and history entry (other query params kept). The route is `noStore: true` (`AppRoute.noStore` → `Cache-Control: no-store`); the SSR HTML never contains the token (tests). The request line with the token still reaches the server / nginx logs once: inherent to emailed links. A missing token or 422 `invalid_token` shows `session.ts` `INVALID_LINK` (the backend's text).
- **New password check** `src/service/newPassword.ts` `newPasswordProblem(pw, label)`: at least 8 characters, at most 72 bytes, both counted in NFC like the server, with the backend's texts. The server still checks everything (unassigned Unicode characters too); a server field error is shown the same way. Reuse it for register and change password (label "New password").
- **`Retry-After` wait** `src/hooks/useRetryWait.ts`: `startWait(seconds)` on a 429, `waitSeconds` counts down on a 1 s clock started then; the submit button is off meanwhile and "You can try again in N s." shows.
- **Field errors:** `JsonApiError.fieldErrors()` under the input (`aria-invalid` + `aria-describedby`), anything else in the `role="alert"` line. `NetworkError` text as is.
- **One request at a time:** a ref guard (two submits in the same tick) + `submitting` disabling the button, as on the login page. Tests fire two `submit` events inside one `act()`: user-event's double Enter can't catch a missing ref (React re-renders in between).
- **Login `?reason=`** notices live in `session.ts` `LOGIN_REASON_NOTICES` (fixed texts, never words from the URL), used by the server's first render and by client navigation. `INFO_NOTICES` are good news: the login page shows them as `role="status"`, the rest as `role="alert"`.
- Pages share `src/pages/login/styles.css`. Every endpoint is in `apiAllowlist.ts` (AD-17). Endpoints a guest calls are also in `AUTH_ENDPOINTS` (`api.ts`: a 401 there is never an expired token); an authenticated one (change password, devices) is **not**, so an expired access token is refreshed and the call retried like any other.

## Forgot + reset password (1.0.3)

- **Routes:** `/auth/forgot-password` (linked from login as "Forgot password?"); `/reset-password`, the exact path the backend's email links to (`APP_BASE_URL/reset-password?token=…`), no alias.
- **Forgot:** `POST /api/auth/password-reset-requests` always answers 202 with the same message (the backend never tells which emails exist); the page shows that message (`meta.message`, else `RESET_LINK_SENT`) instead of the form, plus "the link works 1 hour, asking again stops the earlier ones".
- **Reset token:** `useOneTimeToken` (above); valid 1 h and once.
- **Reset form:** one "New password" `PasswordInput` (AD-24 show / hide, `autocomplete="new-password"`), no confirm field (owner, 2026-12-09: the eye replaces it, NIST). `POST /api/auth/password-resets` `{ token, password }` → 204.
- **After a reset** the backend ended every session and pending login of the account, this browser's too: the page dispatches `loginChallengeCleared` + `sessionEnded({ notice: PASSWORD_RESET_NOTICE })` and replaces the location with `/auth/login?reason=password_reset` (a reload there shows the same notice from the server).
- **Dead link** (no token, or 422 `invalid_token`): `INVALID_LINK` with a link to the forgot page; the form goes.
- **Mock (`MOCK_AUTH=true`):** forgot prints `[mock] password reset link for demo@example.com: /reset-password?token=…` to the server console (no email; other emails print nothing, same 202). The newest link works once, 1 hour. A reset changes the mock's password until the server restarts (the login hint still says `password123`), and ends the pending login; the mock can't end signed-in sessions (its cookies hold none).
- **Checked against the real backend 2026-12-09** (Go boilerplate run locally with `make run 2>&1 | tee <file>`, `ENVIRONMENT=development`, `LOG_LEVEL=debug`, no SMTP: the log mailer prints the link and the sign-in code; FE `MOCK_AUTH=false`, `API_BASE_URL=http://localhost:8080`, port 3000): forgot 202, link from the log, reset 204, old password 401, new password + code 200, used link 422 `invalid_token`; Edge 10/10. `.test` test accounts get no email, so this local run is the way to check email flows.

## Sign up + email verification (1.0.4)

Decisions (owner, 2026-12-09):
- **Routes:** `/auth/register` (the backend's word; linked from login as "Create an account"; button "Create account"); `/verify-email`, the exact path the backend's verification email links to (`APP_BASE_URL/verify-email?token=…`, 24 h, once), no alias, `noStore`.
- **Register form:** Name (`autocomplete="name"`), Email (`autocomplete="username"`, so password managers save it as the login), Password (`PasswordInput`, `new-password`, no confirm field, `newPasswordProblem` before sending). `POST /api/auth/register` `users { name, email, password }` (any other attribute would be a 403). Field errors under their field; the 409 `conflict` ("That email is already registered.", no pointer) goes under the email field too; anything else in the alert.
- **After the 201** the user is **not** signed in (no cookies): "Account created" screen, "We sent a verification link to <email from the 201>", "You can also sign in now: the sign-in code we email verifies your address too.", and a Sign in link that hands the email over in the history state. The login page fills it in from an **effect**, never the first render: the server never sees the history state, so a reload would hydrate a different value.
- **Sign in afterwards** is the normal two-step login (password, then the emailed code, AD-26); the code verifies the email too, so an account that never opens the link is verified at its first sign-in.
- **Verify page:** the verification is sent **automatically once** after the page runs in the browser (an effect; never during SSR, which renders "Verifying your email…"). Stable dependencies keep it to one request (test: the 429 countdown's re-renders send nothing more). 204 → "Your email is verified." (`role="status"`) with Sign in, or Continue (to `/`) when signed in. Dead link → `INVALID_LINK` + "Sign in instead: the sign-in code we email verifies your address too." + Sign in, no retry; signed in → "You're signed in, so your email is already verified." + Continue (review B1). Network error / 429 / 5xx → the message + Try again (off during `Retry-After`), same token.
- **No "send a new verification link"** (`POST /api/me/email-verification-requests`): it needs a signed-in user, and with this backend a signed-in user is always verified (always 409). Not called, not in the allowlist (a test pins the 404). A backend without the login code would need it: add it then, with its own decision.
- **A mail scanner that runs scripts** could open the link first and use it: harmless here (it only verifies, and signing in verifies anyway).
- **Mock (`MOCK_AUTH=true`):** register validates like the backend (one 422 error per field, `.test` refused, 409 for any case of a known email, the demo one included), answers 201 without cookies, and prints `[mock] email verification link for <email>: /verify-email?token=…`; a link works once, 24 h. An account made there **can't sign in** (mock login knows only the demo account): check sign-in of new accounts against the real backend.
- **Checked against the real backend 2026-12-09** (same local setup as reset): register 201, link from the log, 409 (upper-case email), 422 `.test`, verify 204 automatically with exactly one request, used link 422, new account signs in with password + code from the log; Edge 16/16 at 390 px.

## Change password (1.0.5)

Decisions (owner, 2026-12-09):
- **Route** `/account/password`, `protected: true` (the first protected page: a guest gets a 302 to login, the browser's `PrivateRoute` does the same), linked from the nav as "Change password" next to "Hi, <name>" while signed in. `/account/` leaves room for the device list.
- **Fields:** Current password (`current-password`) and New password (`new-password`), each a `PasswordInput` (AD-24), no confirm field. The current one has no length check in the page (the server checks it as sent or in NFC); the new one goes through `newPasswordProblem(pw, "New password")`, the backend's label for it.
- `POST /api/auth/password-changes` `{ current_password, password }` → 204: **this device stays signed in**, every other one is signed out, pending logins end, the owner gets a notice email. The page stays, clears both fields and shows `PASSWORD_CHANGED` as `role="status"` ("Your password was changed. You're still signed in here; other devices were signed out."); the next submit removes it.
- **Errors:** `wrong_password` comes with the `current_password` pointer, so `fieldErrors()` shows it under that field (no special case); the new password's errors under its field; 5 wrong current passwords per 15 min → 429 with `Retry-After` (the right one is refused too until then): the button waits. A 401 `unauthorized` refreshes and retries once; a session-end code signs out (then `PrivateRoute` goes to login).
- Login after a guest's redirect goes to `/`, not back to this page (no `next` on the login page yet; the same for every protected page).
- **Mock (`MOCK_AUTH=true`):** needs the access cookie (401 `unauthorized` without it); the right current password (the demo one, or the last reset / change) sets the new one until restart and ends the pending login; 5 wrong ones in 15 min give a 429 until that window ends (the backend then allows one more every 3 min: not simulated); the right one refills the budget. The mock can't sign out other devices (its cookies hold no session).
- **Checked against the real backend 2026-12-09** (same local setup): guest → login, two browsers signed in, wrong current 422 under its field, short new refused in the page, 204 on the same page with fields cleared, this browser still signed in after a reload, the other sent to login, old password refused, new password + code signs in; Edge 15/15 at 390 px.

## Tests

`ChangePasswordPage.test.tsx` (document sent, 204 clears and stays signed in, message goes on the next submit, wrong current under its field, "New password" client check, server field error, 429 wait, expired token refreshed and retried, ended session signs out, network, one request per double submit, AD-24 on both fields), the nav link and the client-side guest redirect / signed-in render in `App.test.tsx`, SSR "SSR of the change password page (protected)", `RegisterPage.test.tsx` (document sent, Account created without signing in, email handed to login, client password check, 409 / field errors under their fields, 429, network, one request per double submit, AD-24 field), `VerifyEmailPage.test.tsx` (automatic once with the link's token, Verifying… state, token leaves the URL, Sign in vs Continue, dead / missing link with no retry, Try again after a network error, 429 with no extra automatic request), `ForgotPasswordPage.test.tsx`, `ResetPasswordPage.test.tsx` (token leaves the URL but is still sent, sign-out + notice after a reset, dead link, client length checks, server field error, 429 wait, network error, one request per double submit, AD-24 field), `newPassword.test.ts`, `authApi.test.ts`, the mock in `authRoutes.test.ts`, SSR in `app.test.ts` ("SSR of the forgot / reset password pages"), the info notice in `LoginPage.test.tsx`; SSR "SSR of the register / verify email pages", and "forwards … which the auth pages call" (the allowlist entries written out, so dropping one turns red). MSW: `TEST_RESET_TOKEN`, `TEST_VERIFY_TOKEN`, `TEST_CURRENT_PASSWORD`, `wrongPassword()`, `RESET_LINK_SENT`, `invalidResetToken()` (any emailed link), `registeredResponse(name, email)`, `fieldError(field, detail)`.
