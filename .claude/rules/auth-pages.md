---
paths:
  - "src/pages/login/**"
  - "src/pages/forgot-password/**"
  - "src/pages/reset-password/**"
  - "src/service/authApi*.ts"
  - "src/service/newPassword*.ts"
  - "src/service/session.ts"
  - "src/hooks/**"
  - "src/server/mockAuth.ts"
  - "src/server/authRoutes*.ts"
  - "src/test/mswServer.ts"
---
# Auth pages (beyond login)

Generic pages following the Go backend boilerplate's contract (BE `docs/API.md`, copy in `docs/review/be-API.md`); a derived app's own cases are its own work. Built one at a time, each with an AD-23 round. Order (owner, 2026-12-09): forgot + reset password (done 1.0.3), sign up + email verification, change password, device list, `trust_device` on login step 2 (also fixes the mock's demo-credentials hint, shown even against a real backend). Login itself: `login-otp.md`.

## Shared pieces

- **New password check** `src/service/newPassword.ts` `newPasswordProblem(pw, label)`: at least 8 characters, at most 72 bytes, both counted in NFC like the server, with the backend's texts. The server still checks everything (unassigned Unicode characters too); a server field error is shown the same way. Reuse it for register and change password (label "New password").
- **`Retry-After` wait** `src/hooks/useRetryWait.ts`: `startWait(seconds)` on a 429, `waitSeconds` counts down on a 1 s clock started then; the submit button is off meanwhile and "You can try again in N s." shows.
- **Field errors:** `JsonApiError.fieldErrors()` under the input (`aria-invalid` + `aria-describedby`), anything else in the `role="alert"` line. `NetworkError` text as is.
- **One request at a time:** a ref guard (two submits in the same tick) + `submitting` disabling the button, as on the login page. Tests fire two `submit` events inside one `act()`: user-event's double Enter can't catch a missing ref (React re-renders in between).
- **Login `?reason=`** notices live in `session.ts` `LOGIN_REASON_NOTICES` (fixed texts, never words from the URL), used by the server's first render and by client navigation. `INFO_NOTICES` are good news: the login page shows them as `role="status"`, the rest as `role="alert"`.
- Pages share `src/pages/login/styles.css`. Every endpoint is in `apiAllowlist.ts` (AD-17) and in `AUTH_ENDPOINTS` (`api.ts`: a 401 there is never an expired token).

## Forgot + reset password (1.0.3)

- **Routes:** `/auth/forgot-password` (linked from login as "Forgot password?"); `/reset-password`, the exact path the backend's email links to (`APP_BASE_URL/reset-password?token=…`), no alias.
- **Forgot:** `POST /api/auth/password-reset-requests` always answers 202 with the same message (the backend never tells which emails exist); the page shows that message (`meta.message`, else `RESET_LINK_SENT`) instead of the form, plus "the link works 1 hour, asking again stops the earlier ones".
- **Reset token:** read once on the first render (`useState(() => searchParams.get("token"))`, same on server and client, so hydration agrees), kept in memory only, then `navigate(..., { replace: true })` drops `?token` from the address bar and history entry (other query params kept). The route is `noStore: true` (`AppRoute.noStore` → `Cache-Control: no-store`); the SSR HTML never contains the token (test). The request line with the token still reaches the server / nginx logs once: inherent to emailed links, valid 1 h and once.
- **Reset form:** one "New password" `PasswordInput` (AD-24 show / hide, `autocomplete="new-password"`), no confirm field (owner, 2026-12-09: the eye replaces it, NIST). `POST /api/auth/password-resets` `{ token, password }` → 204.
- **After a reset** the backend ended every session and pending login of the account, this browser's too: the page dispatches `loginChallengeCleared` + `sessionEnded({ notice: PASSWORD_RESET_NOTICE })` and replaces the location with `/auth/login?reason=password_reset` (a reload there shows the same notice from the server).
- **Dead link** (no token, or 422 `invalid_token`): the backend's text "This link is invalid or has expired. Ask for a new one." with a link to the forgot page; the form goes.
- **Mock (`MOCK_AUTH=true`):** forgot prints `[mock] password reset link for demo@example.com: /reset-password?token=…` to the server console (no email; other emails print nothing, same 202). The newest link works once, 1 hour. A reset changes the mock's password until the server restarts (the login hint still says `password123`), and ends the pending login; the mock can't end signed-in sessions (its cookies hold none).
- **Not checked against the real backend yet:** needs the reset email from a real inbox.

## Tests

`ForgotPasswordPage.test.tsx`, `ResetPasswordPage.test.tsx` (token leaves the URL but is still sent, sign-out + notice after a reset, dead link, client length checks, server field error, 429 wait, network error, one request per double submit, AD-24 field), `newPassword.test.ts`, `authApi.test.ts`, the mock in `authRoutes.test.ts`, SSR in `app.test.ts` ("SSR of the forgot / reset password pages"), the info notice in `LoginPage.test.tsx`. MSW: `TEST_RESET_TOKEN`, `RESET_LINK_SENT`, `invalidResetToken()`, `fieldError(field, detail)`.
