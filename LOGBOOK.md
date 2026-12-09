# Log book

What each version of the boilerplate changed, newest first. One entry per version in `package.json`, added in the same commit as the version bump. Rules: `.claude/rules/versioning.md` (AD-13).

Types: **feature** = something new for users, **enhance** = an improvement to something that exists (or work users don't see), **fix** = a bug fix, **development** = repository housekeeping.

Versions: every commit bumps the **patch**. The boilerplate is never deployed, so it has no releases, minor bumps or tags. Repos created from it name the boilerplate version they started from or ported (`boilerplate 1.0.1`), so this log shows what they still lack. Before 1.0.1 nothing was versioned; those commits start with their AD id (see `git log`).

A repo created from this boilerplate replaces these entries with its own first one.

---

## 1.0.3 · 2026-12-09 · feature

- **Forgot password** (`/auth/forgot-password`, linked from the login page as "Forgot password?"): enter an email and the backend emails a reset link. The page shows the same message for every email, so it never tells which emails have an account.
- **Set a new password** (`/reset-password`, the path the backend's email links to): one new-password field with the show / hide button. The token from the link is kept in memory and taken out of the address bar as soon as the page loads; the page is never cached and its HTML never contains the token. Too short (under 8 characters) or too long (over 72 bytes) is said before anything is sent, with the backend's own words.
- **After the reset** the backend has ended every session of the account, so the app signs out here too and opens the login page with "Your password was changed. Sign in with your new password." A used or expired link says so and offers a new one. A 429 keeps the button off for the `Retry-After` seconds; a double submit sends one request.
- **Mock (`MOCK_AUTH=true`):** the reset link is printed in the server console (there is no email); the new password works until the server restarts.
- Rules: `auth-pages.md` (new), `ssr-server.md`, `client-state-api.md`, `testing.md`. 50 new behaviour tests (pages, service, password check, mock, SSR, login notice); no existing test changed.

## 1.0.2 · 2026-12-09 · enhance · AD-18

- **`/healthz` now says which version is running**, in the same shape as the Go backend's: `{"jsonapi":{"version":"1.1"},"meta":{"status":"up","version":"1.0.2"},"links":{"self":"/healthz"}}` instead of the plain text `ok`. After a deploy, `curl -s https://<domain>/healthz` shows the live FE version, like the backend's.
- **`deploy.sh` passes only when the new container reports the version just deployed**, not just any answer, and on failure prints the last `/healthz` answer next to the log lines.
- 1 new behaviour test (the exact text `deploy.sh` waits for is what the app answers); 4 changed (they checked for `ok`, now for status up and the version in the backend's shape).

## 1.0.1 · 2026-12-09 · feature · AD-13

- **Every page shows the app version in its footer** ("Version 1.0.1"), also under the error screen of a page that crashed, so a bug report can name the version.
- **`package.json` is the only version source.** webpack puts it into the client and the server bundle alike (SSR and hydration show the same number), and the Docker image is tagged with it. Only the version string goes into the bundle, never the rest of `package.json`.
- **Every commit bumps the patch and adds an entry here**, titled `[type][AD-xx?][x.y.z] summary`.
- 8 new behaviour tests: footer on a page, for a signed-in user and under the error screen; the server-rendered footer; the client and the server webpack config each put the `package.json` version in; the app reads that version; it is a plain `x.y.z`.
