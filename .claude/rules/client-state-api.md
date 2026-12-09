---
paths:
  - "src/store/**"
  - "src/service/**"
  - "src/client/**"
  - "src/pages/**"
  - "src/enums/**"
---
# Client state, auth and API

**State (`src/store/index.ts`):** one Redux Toolkit slice `data` with `items`, `about`, `auth`, `authNotice`, `loginChallenge` (AD-26, browser memory only), `error`. `createStore(preloadedState)` is called per request on the server and once on the client (seeded from `__PRELOADED_STATE__`). Auth status is tri-state (`src/enums/auth.ts`): `CHECKING` / `AUTHENTICATED` / `UNAUTHENTICATED`; `PrivateRoute` renders `null` while CHECKING instead of redirecting.

**Auth flow (backend contract: Go backend boilerplate `docs/API.md`):** cookie-only session, HttpOnly `app-access-token` (path `/`) and `app-refresh-token` (path `/api/auth`); both cookies live as long as the session, the access JWT inside 15 min. The client never sees token values. `loginThunk` posts a JSON:API `sessions` document: a 200 stores the account from the login response (no extra `me`), a 202 `login-challenges` stores the challenge for the email-code step (`verifyLoginCodeThunk`, `resendLoginCodeThunk`; AD-26, details in `login-otp.md`); failure → UNAUTHENTICATED + rejected with the API's `detail`. `logoutThunk` logs out locally even when the API call fails. An expired access token on a page load is refreshed by the server before rendering (AD-25, `ssr-server.md` item 1a); the client's refresh below covers API calls after the page loaded. `checkSessionThunk` (dispatched by `src/client/index.tsx` when the server rendered CHECKING: backend down/slow, or the token still rejected right after a resume) calls `me`; its 401 goes through the refresh below. `sessionEnded({ notice })` logs out and keeps a notice for the login page (only `account_inactive` sets one: the backend's `detail`).

**New backend endpoint:** add its method + path to `src/server/apiAllowlist.ts` in the same change (AD-17, `ssr-server.md` item 8b), or the FE server answers it 404 and it never reaches the backend.

**API client (`src/service/api.ts`):** axios on `/api` with credentials, `Accept` and `Content-Type` `application/vnd.api+json` (anything else with a body is a 415). 401 handling branches on `errors[0].code`, never on `detail`:
- `unauthorized` → one refresh, then retry the request once. Never a loop: a request that is 401 again after its retry is rejected.
- refresh `refresh_superseded` (another tab rotated < 10 s ago) → retry once, no second refresh, no logout.
- `session_expired` / `session_ended` / `account_inactive`, from the refresh or from any request → `sessionEnded` (protected pages then go to login), no retry.
- refresh 500 / network → reject the request, stay logged in (the backend didn't clear the cookies).
- 401 from `/auth/login|login-otp-verifications|login-otp-resends|register|refresh|logout`, or with an unknown code → rejected as-is.
- **Single-flight:** concurrent 401s in a tab share one refresh. Across tabs with Web Locks (`app-auth-refresh`): a tab that gets the lock at once refreshes; one that had to wait first calls `/me` (the other tab's new cookies may already work) and refreshes only if that is still `unauthorized`. Without Web Locks the backend's `refresh_superseded` covers the race. The refresh and that check use a second axios instance without interceptors.
- `storeRef` lets axios dispatch (no hooks); `src/client/index.tsx` calls `setStore`. `authApi.ts` turns JSON:API errors into `AuthApiError(detail || title)` (with `code` and a 429's `retryAfterSeconds`) with a per-call fallback.

**Data fetching pattern:** a page needing server data defines static `fetchData(store)` (see `About.tsx`), run by the server before render, and also fetches in `useEffect` for client-side navigations. Both paths dispatch the same actions. `/api` belongs to the backend: demo data from elsewhere is fetched from its own URL, not through `/api`.

**Loading overlay:** `Loading` provides `useLoading()` (`undefined` outside the provider, so callers use `loadingCtx?.setLoading`).
