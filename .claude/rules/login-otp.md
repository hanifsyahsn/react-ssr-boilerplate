---
paths:
  - "src/pages/login/**"
  - "src/service/authApi*.ts"
  - "src/server/mockAuth.ts"
  - "src/server/authRoutes*.ts"
  - "src/store/**"
  - "src/types/auth.ts"
  - "src/test/mswServer.ts"
---
# Login step 2: email OTP code (AD-26)

**Status:** implemented 2026-12-03 (contract: BE `docs/API.md`, copy in `docs/review/be-API.md`). Recorded 2026-11-30 from the Go backend boilerplate's notice (its decision 0023, since BE commit 62f5bb5). Full contract: BE `docs/API.md` (`POST /api/auth/login`, `login-otp-verifications`, `login-otp-resends`, Client guide). Every login needs the code; no switch, `trust_device` still asks for it.

## Flow

1. **Password:** `POST /api/auth/login` (same body: `email`, `password`, `trust_device`). Right password → **202** with a `login-challenges` resource; no cookie, no token yet. Attributes:
   - `challenge_token`: keep **in memory only** (never localStorage / cookie / URL); sent back in step 2.
   - `email_masked`: for the code screen text ("Code sent to j***@example.com").
   - `expires_at`: code lives 5 min; after that, back to the password step.
   - `resend_available_at`, `resends_left`: when "resend" may be enabled and how many are left.
   - Existing errors unchanged (401 `unauthorized`, 401 `account_inactive`, 429).
2. **Code:** `POST /api/auth/login-otp-verifications` with `challenge_token` + `code` (a 6-digit **string**, leading zeros count: `"042917"`). **200** = exactly the old login success (both cookies set, account in `data`, token in `meta` for non-browser clients); everything that used to run after login runs after this step. Branch on `code`, never on `detail`:
   - 422 `wrong_code` → challenge still alive, let the user retype.
   - 422 `invalid_challenge` → challenge dead (expired, used, newer login, password reset / changed, 5 wrong tries) → back to the password step.
   - 401 `account_inactive` → back to the login screen.
   - 429 `too_many_requests` → show the message, honour `Retry-After` (seconds).
3. **Resend:** `POST /api/auth/login-otp-resends` with `challenge_token`. 200 → updated `login-challenges` (same token, new `expires_at` and `resend_available_at`, `resends_left` − 1); the old code stops working. 60 s between sends, max 3 per login: button disabled until `resend_available_at`, hidden when `resends_left` = 0. Errors: 429 (follow `Retry-After`); 422 `resend_limit_reached` (last code stays valid until it expires, then log in again); 422 `invalid_challenge` → password step.

## Decisions for the FE

- **Branch on the login response, not on a version:** 202 + `login-challenges` → code screen; 200 → backend hasn't adopted it yet, old flow. So the FE can ship first without breaking login.
- A correct code marks the email verified: a signed-in user is always `email_verified: true`, and `POST /api/me/email-verification-requests` answers 409 for them. No "verify your email" banner for signed-in users.
- Password reset / change ends a pending challenge (old code → `invalid_challenge`).
- Test accounts (QA, app store review, monitoring) end in `.test`, get no email, have a fixed code from the BE team; same FE flow, no special branch.
- Local dev without SMTP: code is in the BE log at `LOG_LEVEL=debug`, or use a test account.
- The countdowns (resend, a 429's `Retry-After`) run on a 1 s clock that is reset to `Date.now()` when a wait starts, so the seconds shown match the backend's.
- `expires_at` passed (also while the user waits on the code step) → back to the password step with the fixed text "This sign-in has expired. Please sign in again." (`EXPIRED_SIGN_IN`). The password field is emptied once the code step opens (not kept in memory); "Use a different account" drops the challenge.
- The code field takes digits only (max 6, cut in `onChange`), `inputMode="numeric"`, `autocomplete="one-time-code"` (phones offer the code from the email / SMS). **No `maxLength`:** the browser cuts a pasted `" 123456"` / `"123 456"` to 6 characters before `onChange`, losing a digit.
- **One auth request at a time** (login, verify, resend): a ref guard (catches a second submit before React re-renders) + `submitting` disabling every button. The loading overlay stops clicks, not a second Enter / Space, and each extra request costs: a code try (5 per login), a resend-wait 429 right after a sent code, or a second login email that kills the first challenge.
- A new challenge clears `authNotice` (the old session's notice would come back on "Use a different account").
- A resend that succeeds clears any error, so a code that expired while the resend was in flight doesn't leave "expired" next to "We sent a new code".
- `trust_device` ("Remember this device", 1.0.10): a checkbox on the password step, sent with `POST /api/auth/login` only (the code step has no say); details in `auth-pages.md`.
- Derived backends adopt it one by one and turn OTP on only after SMTP, the FE code screen and test accounts are ready: tell the BE team when a FE's code screen is live.

## Where (port from these)

- `src/service/authApi.ts`: `login()` returns `{ kind: "signedIn", user } | { kind: "challenge", challenge }` (202 + `login-challenges` → challenge), `verifyLoginCode`, `resendLoginCode`; failures come from `toApiError` (AD-16): a `JsonApiError` with `code` and `retryAfterSeconds` (`Retry-After`), or a `NetworkError` / `TimeoutError` whose own text is shown.
- `src/store/index.ts`: `loginChallenge` (times as epoch ms; the server never sets it, so it is null in `__PRELOADED_STATE__`), `verifyLoginCodeThunk`, `resendLoginCodeThunk` (reject with `AuthFailure { message, code, retryAfterSeconds }`); `invalid_challenge` / `account_inactive` clear the challenge, `resend_limit_reached` sets `resendsLeft` 0, `setAuthUser` clears it.
- `src/service/api.ts`: the two OTP endpoints are in `AUTH_ENDPOINTS` (their 401 `account_inactive` is about the login, never a refresh or `sessionEnded`). The interceptor matches with `url.includes`, so `"/auth/login"` already covers them by prefix; they are listed so the list still holds if the matching becomes exact.
- Clock skew (parked): `expires_at` / `resend_available_at` are compared with the browser's clock as is; a browser clock minutes fast expires a new code at once. Fix if it shows up: offset from the response's `Date` header.
- `src/pages/login/LoginPage.tsx`: the password step and the code step in one page.
- Mock (`MOCK_AUTH=true`): `src/server/authRoutes.ts` + `mockAuth.ts`, login answers 202, the code is always `MOCK_LOGIN_CODE` (`123456`), with expiry, 5 wrong codes, 60 s / 3 resends, `Retry-After`; `createAuthRouter(latencyMs, now)` takes a clock for tests.
- Tests: `authRoutes.test.ts` (mock contract), `authApi.test.ts`, `store/index.test.ts`, `LoginPage.test.tsx` (every branch above through MSW), `app.test.ts` (SSR has no challenge). MSW: `challengeDocument()`, `challengeResponse()`, `TEST_LOGIN_CODE`, `TEST_CHALLENGE_TOKEN` in `src/test/mswServer.ts`; its default login answers 202.
