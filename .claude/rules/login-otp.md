---
paths:
  - "src/pages/login/**"
  - "src/service/authApi*.ts"
  - "src/server/mockAuth.ts"
  - "src/store/**"
  - "src/types/auth.ts"
  - "src/test/mswServer.ts"
---
# Login step 2: email OTP code (AD-26, PLAN, not built yet)

Recorded 2026-11-30 from the Go backend boilerplate's notice (its decision 0023, since BE commit 62f5bb5). Full contract: BE `docs/API.md` (`POST /api/auth/login`, `login-otp-verifications`, `login-otp-resends`, Client guide). Every login needs the code; no switch, `trust_device` still asks for it.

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
- To build here: code screen + resend in the login page, `authApi` calls, Redux state for the challenge (memory only, not in `__PRELOADED_STATE__`), `mockAuth.ts` (`MOCK_AUTH=true`) answering 202 + a fixed code so the boilerplate still runs without BE, MSW handlers, behaviour tests for every branch above.
- Derived backends adopt it one by one and turn OTP on only after SMTP, the FE code screen and test accounts are ready: tell the BE team when a FE's code screen is live.
