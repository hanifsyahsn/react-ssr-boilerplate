---
paths:
  - "src/store/**"
  - "src/service/**"
  - "src/client/**"
  - "src/pages/**"
  - "src/enums/**"
  - "src/hooks/**"
---
# Client state, auth and API

**State (`src/store/index.ts`):** one Redux Toolkit slice `data` with `items`, `about`, `auth`, `authNotice`, `loginChallenge` (AD-26, browser memory only), `error`. `createStore(preloadedState)` is called per request on the server and once on the client (seeded from `__PRELOADED_STATE__`). Auth status (`src/enums/auth.ts`): `CHECKING` / `AUTHENTICATED` / `UNAUTHENTICATED` / `CHECK_FAILED` (since 1.0.64: the backend gave no clear answer). `PrivateRoute` renders `null` while CHECKING, and "Try again" (`SessionCheckFailed`) on CHECK_FAILED; only UNAUTHENTICATED goes to login. Code that treats "not signed in" as "signed out" must leave out both (`WebPushProvider`).

**Auth flow (backend contract: Go backend boilerplate `docs/API.md`):** cookie-only session, HttpOnly `app-access-token` (path `/`) and `app-refresh-token` (path `/api/auth`); both cookies live as long as the session, the access JWT inside 15 min. The client never sees token values. `loginThunk` posts a JSON:API `sessions` document: a 200 stores the account from the login response (no extra `me`), a 202 `login-challenges` stores the challenge for the email-code step (`verifyLoginCodeThunk`, `resendLoginCodeThunk`; AD-26, details in `login-otp.md`); failure → rejected with the API's `detail`; whoever is still signed in here stays so (since 1.0.64). `logoutThunk` (since 1.0.64): when the API call fails the user stays signed in and `LogoutButton` says so; the backend answers 204 also for a session that is over, and only the server can remove the HttpOnly cookies, so "logged out" on a failure was untrue, on a shared computer dangerously so. An expired access token on a page load is refreshed by the server before rendering (AD-25, `ssr-server.md` item 1a); the client's refresh below covers API calls after the page loaded. `checkSessionThunk` (dispatched by `CheckSession` in `src/client/index.tsx` when the server rendered CHECKING: backend down/slow, or the token still rejected right after a resume) calls `me`; its 401 goes through the refresh below. Only a session-end code logs out; any other failure is CHECK_FAILED. `sessionEnded({ notice })` logs out and keeps a notice for the login page (`account_inactive`: the backend's `detail`; a password reset: `PASSWORD_RESET_NOTICE`, see `auth-pages.md`).

**New backend endpoint:** add its method + path (and its `timeoutMs` when the backend may take over 30 s) to `src/server/apiAllowlist.ts` in the same change (AD-17, `ssr-server.md` item 8b), or the FE server answers it 404 and it never reaches the backend.

**API client (`src/service/api.ts`):** axios on `/api` with credentials, `Accept` and `Content-Type` `application/vnd.api+json` (anything else with a body is a 415). 401 handling branches on `errors[0].code`, never on `detail`:
- `unauthorized` → one refresh, then retry the request once. Never a loop: a request that is 401 again after its retry is rejected.
- refresh `refresh_superseded` (another tab rotated < 10 s ago) → retry once, no second refresh, no logout.
- `session_expired` / `session_ended` / `account_inactive`, from the refresh or from any request → `sessionEnded` (protected pages then go to login), no retry.
- refresh 500 / network → reject the request, stay logged in (the backend didn't clear the cookies).
- 401 from `/auth/login|login-otp-verifications|login-otp-resends|register|email-verifications|password-reset-requests|password-resets|refresh|logout`, or with an unknown code → rejected as-is. Matched on the path alone, never the query.
- `/auth/password-changes` and `/me/sessions` (device list, sign-out) are authenticated calls and deliberately **not** in that list: their `unauthorized` refreshes and retries like any other.
- **Single-flight:** concurrent 401s in a tab share one refresh. Across tabs with Web Locks (`app-auth-refresh`): a tab that gets the lock at once refreshes; one that had to wait first calls `/me` (the other tab's new cookies may already work) and refreshes only if that is still `unauthorized`. Without Web Locks, or when the browser refuses them (a sandboxed iframe), it is one refresh per tab and the backend's `refresh_superseded` covers the race. The refresh and that check use a second axios instance without interceptors.
- `storeRef` lets axios dispatch (no hooks); `src/client/index.tsx` calls `setStore`. `authApi.ts` throws through `toApiError(err, fallback)` (AD-16, below).

**JSON:API module (AD-16, `src/service/jsonApi/`, types in `src/types/jsonApi.ts`):** the only code that reads or writes JSON:API; services and pages never walk `included` or read `errors[0]` themselves (`session.ts`' `firstApiError` stays for the 401 interceptor and SSR, which branch on the code only).
- `deserializeOne` / `deserializeMany` (with `meta` paging, `JsonApiPageMeta`, and `links`) / `deserialize`: `{ id, type, ...attributes, <relationship>: resolved }`. `id` / `type` always the resource's own; a resource not in the document stays an `{ id, type }` stub; a links-only relationship is left out; a loop becomes a stub, so the result is a tree (safe for Redux and the SSR dump); names are set with `defineProperty` (a `__proto__` key can't change a prototype). A service maps the result to its own type and keeps only the fields the app uses (`authApi.toUser` drops `email_verified` etc.).
- `buildQuery` / `withQuery`: `include` (`[]` → `include=`, expand nothing; leave out for the endpoint's default), `fields`, `sort`, `filter` (empty values left out: the backend reads `filter[q]=` as a filter on ""), `page`. Values are percent-encoded.
- `serialize(type, attributes?, { id, relationships })`: one resource object; `id` only on an update; send only attributes the endpoint takes (anything else is a 403).
- Errors: `toApiError(err, fallback)` → `JsonApiError` (`status`, `code` of the first error, `errors`, `requestId` from `X-Request-ID`, `retryAfterSeconds` from a whole-seconds `Retry-After`; `message` = first `detail`, else `title`, else the fallback, else `DEFAULT_ERROR_MESSAGE`; a 5xx message ends with `(ref: <id>)`, a 4xx explains itself), `NetworkError` ("Can't reach the server..."), `TimeoutError` (after `API_TIMEOUT_MS`, 40 s for the whole call; an upload or download that may take longer passes its own `timeout`). A cancelled request and any other Error come back unchanged. Forms: `fieldErrors()` (first message per attribute, a nested pointer under its top attribute) under the inputs, `pointerErrors()` (first message per whole path, `rows/2/due_date`, `~1` / `~0` undone) for forms with repeated rows, `otherMessages()` (no attribute pointer) in the alert.

**Data a page is about** (loaded on the server, no second request in the browser): `page-data.md`. `/api` belongs to the backend: demo data from elsewhere is fetched from its own URL, not through `/api`.

**Data hooks (AD-33, optional, since 1.0.35):** for data loaded only in the browser; `usePageData` (`page-data.md`) is built on `useApi`.
- `useApi(key, load, { keepData })` (`src/hooks/useApi.ts`) → `{ data, error, loading, reload }`. The old data stays during a reload and next to its error, so show a skeleton only when `data` is undefined, never on `loading` alone. A late answer is dropped. Another `key` starts without data (no record under another's name), except with `keepData`, for pages and filters of one list. Data of the signed-in user: key `null` after logout, which forgets it. `error` is what the service threw: its `message` is ready to show (AD-16).
- `usePolling(callback, ms | null)` (`src/hooks/usePolling.ts`): not while the tab is hidden, at once when it is visible again and a call was due, never a second call on top of a slow one. `usePolling(reload, 30_000)`.

**Loading overlay:** `Loading` provides `useLoading()` (`undefined` outside the provider, so callers use `loadingCtx?.setLoading`).

**Nothing is dispatched before hydration** (`CheckSession` in `src/client/index.tsx` runs in an effect): the session check fails at once when offline, and a store that no longer fits the server's HTML makes React throw the page away (error 418). `serverState` on the Redux `Provider` is not enough: it covers `useSelector`, not `usePageData`, which reads the store itself.
