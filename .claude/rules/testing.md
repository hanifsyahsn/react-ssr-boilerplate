---
paths:
  - "src/**"
  - "vitest.config.mts"
---
# Testing (mandatory)

CI (`.github/workflows/ci.yml`) runs typecheck, `test:coverage` and build on every push and PR, and fails below the thresholds in `vitest.config.mts` (95% lines/statements/functions, 90% branches). Repos started from this boilerplate keep this rule.

- **Every behaviour gets a test that asserts the outcome** (rendered text, store state, HTTP status/body/cookies, navigation), not one that only executes the code. Name tests after the behaviour in plain words (`"redirects an unauthenticated user to /auth/login"`) so a failure reads as the rule that broke. A new page, endpoint, reducer, thunk or edge case ships with its tests in the same change.
- **Coverage is supporting evidence, not the goal.** Never lower a threshold to make a change pass; add the missing behaviour test. When a change breaks existing tests, first report which behaviours broke and why, then change code or tests.
- Check that a new test can fail: break the code it guards once and see it go red.
- Tests live next to the code as `*.test.ts(x)`. Default environment is jsdom; server tests start with `// @vitest-environment node`.
- Tests must never hit the real network: client HTTP goes through MSW (unhandled requests fail), `fetch` callers (e.g. `About.fetchData`) get `vi.stubGlobal("fetch", ...)`.

**Stack:** Vitest, React Testing Library + `user-event` + jest-dom, MSW, supertest.

**Helpers (`src/test/`):**
- `renderWithProviders(ui, { store, route, path })`: renders inside Router + Redux + Loading like the real app; returns `location()` (pathname) and `search()` (query, `?` included) to assert navigation.
- `makeStore()`, `authenticated`, `checking`, `TEST_USER`: seed state.
- `setupMswServer()`, `server`, `API`, `apiError(status, code, detail)`, `userDocument()`, `meResponse()` (`mswServer.ts`): fake backend following the backend's session contract (JSON:API, 401 `code`, `GET /api/me`); its login answers 202 + a challenge and `TEST_LOGIN_CODE` signs in (AD-26): `challengeDocument({ expiresInMs, resendInMs, resendsLeft })`, `challengeResponse()`, `TEST_CHALLENGE_TOKEN`. Forgot / reset password, sign up, verify email: `TEST_RESET_TOKEN` / `TEST_VERIFY_TOKEN` (any other token is `invalid_token`), `RESET_LINK_SENT`, `invalidResetToken()`, `registeredResponse(name, email)` (the 201), change password: `TEST_CURRENT_PASSWORD` (any other is `wrongPassword()`), device list: `TEST_DEVICES`, `devicesResponse(devices)` (sign-out answers 204), `fieldError(field, detail)` (a 422 on one attribute). A page test for a one-step backend overrides login with a 200 `userDocument()`.
- `testApp(overrides)`: the real Express app (`createApp`) with the mock session endpoints on (`mockAuth: true`, no latency) and live reload off; pass `mockAuth: false` + `apiBaseUrl` of a fake backend started on port 0 to test the real contract. `VALID_ACCESS` / `EXPIRED_ACCESS`: mock access cookies. `preloadedState(html)` reads the state out of SSR HTML.
- `fixtureRoutes.tsx`: fake route table, swapped in with `vi.mock("../routes", () => import("../test/fixtureRoutes"))` to test the server's page contract.

**Layers:**
- Unit: reducers/thunks, `authApi`, axios 401-refresh interceptor, live reload config/script/endpoint, the JSON:API module (`src/service/jsonApi/*.test.ts`, AD-16: deserialize incl. cycles / stubs / `__proto__`, query, serialize, `toApiError` with hand-built `AxiosError`s for answers, network, timeout, cancel).
- Component: pages, `PrivateRoute`, `Loading`, `ErrorBoundary` (AD-28: fixed screen, log, Reload via `vi.stubGlobal("location", { reload })`, reset on navigation).
- Integration: `LoginPage` → thunk → axios → MSW; `App` with the real route table; `App.errorBoundary.test.tsx` (AD-28: `App` with the fixture routes, a crashing page keeps the nav and is left through it); `src/server/app*.test.ts` (SSR, auth, redirects, proxy and its AD-17 allowlist, static, the AD-28 500 page and its log in `app.routes.test.ts`, via supertest); `src/server/apiAllowlist.test.ts` (the matcher with `:param` entries); `src/server/resumeSession.test.ts` (AD-25: resume flow, loop guard, session-end codes, safe `next`, mock and real contract); `src/server/securityHeaders.test.ts` (AD-27: pages, 404, 500, redirects, static, `/api` proxy and mock answers, proxy error, Express fallback); `src/server/healthz.test.ts` and `src/server/shutdown.test.ts` (AD-18 / AD-15, the shutdown one against real HTTP servers and sockets); `src/server/boot.test.ts` (AD-11 inline scripts run in jsdom: early tap, blocked native submit, bundle onerror with a fake `sessionStorage` / `location`), `src/components/loading/LiftLoader.test.tsx` (real SSR HTML typed into, then hydrated: typed values reach React's state, the replayed tap sees them), `src/server/clientAssets.test.ts` and `src/test/webpackAssets.test.ts` (AD-10 manifest); `src/test/appVersion.test.ts` (AD-13: both webpack configs define `__APP_VERSION__` from `package.json`), the footer version in `App.test.tsx`, `App.errorBoundary.test.tsx` and the SSR HTML in `app.routes.test.ts`; `src/client/index.test.tsx` hydrates real server HTML with the real client entry and fails on a hydration mismatch (checks the server's DOM nodes survive, since React 19 reports mismatches via `reportError`, not `console.error`), and the AD-11 boot end to end: Logout tapped before React logs out, email + password typed and Log in tapped before React sign in with them.
