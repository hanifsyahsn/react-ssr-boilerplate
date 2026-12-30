---
paths:
  - "src/serviceWorker/**"
  - "src/service/webPush*"
  - "src/service/pushApi*"
  - "src/components/web-push/**"
  - "src/pages/devices/**"
  - "webpack.client.js"
---
# Web push (AD-41)

A signed-in user can get notifications on this device while the app is closed. **Conditional:** the backend offers web push. Without it (`GET /api/app-config` is a 404, or its `web_push_public_key` is `null`) nothing shows. First in server app M; this version differs on purpose where noted.

## Backend contract

Built by the backends of the first apps, **not yet in the Go backend boilerplate** (checked 2026-12-27), so `docs/review/be-API.md` doesn't have it.
- `GET /api/app-config` → `app-configs` (id `current`) with `web_push_public_key` (base64url) or `null`. Signed-in users.
- `POST /api/me/push-subscriptions` `push-subscriptions { endpoint, p256dh, auth }` → 201 with its id. An upsert by `endpoint`, tied to the caller's user and session. The type has a **hyphen**; server app M's backend says `push_subscriptions` (another type is a 409), so change it in `pushApi.ts` when porting there.
- `DELETE /api/me/push-subscriptions/:id` → 204.
- Push payload: `{ title, body, link, tag }` (`notification_id`, `unread_count` are ignored here).
- The backend's own duty: delete the subscriptions of a session that ends (logout, remote sign-out, password change, deactivation), **never push to an expired session**, delete an address the push service answers 404 / 410.

## Rules

- **Card** (`PushCard`, bottom right): only for a signed-in user, when the browser and the backend can, the permission isn't denied and push is off for this user here. *Not now* = until their next local day; *Don't ask again* = for good. Not on `/account/devices`, which has the switch.
- **Switch** (`PushSetting`, devices page): on / off, also after *Don't ask again*. Turning off counts as *Don't ask again*. A change in another tab shows here at once (`storage` event). Blocked → text only, since only the browser's settings undo it.
- **The permission question only from a click**, and before anything else is awaited (`enablePush`): some browsers refuse it once the click is over.
- **The choice is per user and per browser:** `localStorage` `app-web-push:<user id>`. On a shared computer user B neither inherits A's push nor A's "no". Storage blocked → never ask (a "no" couldn't be remembered).
- **`WebPushProvider` follows the auth state**, whichever way it changes. Signed in + opted in: subscription checked and POSTed once per page load (heals a new session, a new server key, a subscription the browser replaced). Signed in, not opted in: a leftover subscription is somebody else's and goes. A leftover goes **before** the backend is asked, since that call may fail. **Another user signs in without a sign-out** (the login page is open to signed-in users): the first one's subscription and shown notifications go first. **Nobody signed in** (logout, ended session, a guest's page load): unsubscribed in the browser and shown notifications closed. A logout that failed leaves the user signed in, so it stays (since 1.0.64). CHECKING / CHECK_FAILED: nothing.
- **One job at a time** (`inTurn`), in the order asked. **Before the POST and before the choice is stored it checks the same sign-in still counts** (`isCurrent`; the same user signing out and in again is a new one): subscribing can take 40 s, and the POST would then carry the next user's cookies and save it as theirs. It isn't checked between the earlier steps of a page load: a sign-out there costs at most one needless `GET /api/app-config` and a subscription that is dropped again unsent. A change left open by the last user (an unanswered permission question) doesn't lock the next one's buttons; the API calls have a 15 s timeout so a hanging one can't hold up the clean-up.
- `serviceWorker.ready` is not used: it never settles when the install fails.

## Service worker

- `src/serviceWorker/sw.ts` (entry) + `pushWorker.ts` → `dist/client/sw.js`, a second webpack entry with a fixed name. `GET /sw.js` is `no-cache`; a build without it is a plain 404. Registered only when a user turns push on.
- **No `fetch` handler, no cache:** AD-10 is untouched, and a new version may take over at once (`skipWaiting`).
- **Every push is shown, also when a tab has the focus** (differs from server app M, which has its own bell): browsers require a visible notification and may take the permission away otherwise. An app with a bell that wants to skip must check Safari first.
- **A click never navigates an open tab** (it may hold a half-filled form): focuses the tab already on that URL, else opens a new one. The link goes through `safeNext` (AD-37).
- Page CSP: `worker-src 'self'` (AD-40).

## Not covered

- **iPhone / iPad:** web push exists there only for an app added to the Home Screen, which needs a manifest and icons: there since 1.0.36 (`icons.md`). In a normal Safari tab the card doesn't show; in the installed app it should, but no real iPhone has shown it yet.
- **Not tested yet, must be before an app releases push to its users** (owner, 2026-12-28: postponed; bring it up when a new repo is created or a repo takes AD-41 over). On that app's HTTPS address with its real backend:
  - **Android Chrome** and **Safari on a Mac** (16.1+, macOS 13+): turn it on, a push arrives, **clicking the real notification** opens its page (never done yet, on a computer neither), a logout stops it. Android 13+ also asks permission for Chrome itself; some brands' battery savers delay or hide pushes.
  - Backend: the VAPID `subject` is a real `mailto:` or `https:` address (Apple's push service is said to refuse others, `localhost` included; not checked), and the server can reach `web.push.apple.com`.
  - Many iPhone users? Then the app's own icons (`icons.md`) and a check on a real iPhone come first.
- A session that runs out with no tab open: only the backend can stop it until the next visit.
- Notification categories, a test-push button and app badges are each app's own work.
- **The first subscription in a browser profile can take long** (7 to 40 s seen in fresh Edge and Chrome profiles, 64 s on a busy machine, 2026-12-27; `subscribe()` has no timeout): the card says "Enabling…", the switch "Turning on…". A sign-out meanwhile waits its turn, then drops it.
- Needs HTTPS (or localhost).
- **Mock (`MOCK_AUTH=true`):** the three endpoints work, with a real key whose private half was thrown away, so nothing is ever sent.

## Tests

`src/components/web-push/webPush.test.tsx` (App with a fake browser, `src/test/fakePush.ts`, and MSW: every rule above), `src/service/pushApi.test.ts` (the 15 s limit), `src/serviceWorker/pushWorker.test.ts` (payloads, clicks, `OFF_SITE_PATHS`), `src/server/webPush.test.ts` (`/sw.js`, build names, mock), the allowlist in `app.test.ts`, `worker-src` in `csp.test.ts`. MSW: `appConfigResponse(key)` (default `null`), `pushSubscriptionResponse(id, endpoint)`.
