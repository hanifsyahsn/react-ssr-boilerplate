# React SSR boilerplate

A starting point for web apps with a login: React 19 rendered on the server by one small Express app, without Next.js. You can read everything between the request and the HTML here, in a few files.

**In it:**
- **Server rendering** with React Router 7 and Redux Toolkit. The page's data is loaded before it is rendered, and the browser goes on with the same state.
- **Login pages:** sign in with an email code, sign up, verify email, forgotten password, change password, list of signed-in devices. The session lives in HttpOnly cookies and is renewed without the user noticing.
- **Security:** a strict script policy (CSP) with a nonce, security headers, only listed API calls reach the backend, no redirect to another site.
- **Fast pages:** each page is a file of its own, compressed at build time and cached for a year under a hashed name.
- **Ready for production:** Docker files, health check, clean shutdown, JSON logs with a request id, errors in the visitor's browser reported to the server's own log, metrics for Prometheus (off until you set `METRICS_ADDRESS`).
- **Shared pieces:** dialog, confirm dialog, menu, password field, data and polling hooks, web push, error screen.
- **Tests:** over a thousand in Vitest, and the main flows in Chromium and WebKit with Playwright, accessibility scan included.

## Run it

You need [Node.js](https://nodejs.org) 24. No backend: a built-in mock can answer the login calls.

```bash
git clone https://github.com/hanifsyahsn/react-ssr-boilerplate.git
cd react-ssr-boilerplate
npm ci
cp .env.example .env     # then remove the "# " in front of MOCK_AUTH=true
npm run dev
```

Open http://localhost:3000. The login page shows the demo account. A change in `src/` builds again and reloads the page.

With a real backend, leave `MOCK_AUTH` out and set `API_BASE_URL`: every allowed `/api/...` call goes there with its path unchanged. The app expects [JSON:API](https://jsonapi.org) answers; the calls it makes are listed in `src/server/apiAllowlist.ts`.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | builds, starts, and starts again on every change |
| `npm test` | unit and integration tests; `npm run test:watch` while you work |
| `npm run check` | lint, types, tests with coverage: what CI runs |
| `npm run test:e2e` | production build and the tests in real browsers (once before: `npx playwright install chromium webkit`) |
| `npm run build`, then `npm start` | the production server (set `NODE_ENV=production` for the build too) |
| `npm run check:size` | how much a visitor downloads, against a budget |
| `npm run audit:prod` | known security problems in the packages that ship; `npm run audit:image`: in the Docker image |

`npm start` runs as production, where the mock needs a second key on purpose: see `.env.example`, which explains every setting.

## Where things are

| Folder | What |
|---|---|
| `src/routes.ts` | every page and its address |
| `src/pages/` | the pages |
| `src/components/`, `src/hooks/` | what pages share |
| `src/service/` | calls to the backend |
| `src/store/` | the Redux state |
| `src/server/` | the Express server: rendering, proxy, headers, logs |
| `src/client/index.tsx` | where the browser takes over |
| `e2e/` | tests in real browsers |
| `public/` | icons and the web app manifest, placeholders to replace |

**Add a page:** a component with a default export in `src/pages/<name>/`, a `lazyPage` line and an entry in `src/routes.ts`, and a test. A page that needs data in its first HTML has a static `fetchData`; `Note` in `src/test/fixtureRoutes.tsx` is a complete example.

## Start your own app from it

```bash
npm run new-repo -- ../my-app --title "My App"
```

This makes a repo in `../my-app` with its own name and a fresh history, without the About demo page, which calls a public demo API from your server. Everything is staged, nothing is committed. What is left is yours: the icons in `public/` and `API_BASE_URL` in `.env`.

**Deploy:** `./build.sh && ./deploy.sh` on a server with Docker, behind nginx. Settings per server are in `.env`; the files stay the same everywhere. Details: [`docker-deploy.md`](.claude/rules/docker-deploy.md).

## More

The reasons behind it are short files in [`.claude/rules/`](.claude/rules/), one topic each; the list is in [`CLAUDE.md`](CLAUDE.md). The decisions have numbers (AD-xx) and are in [`architecture-decisions.md`](.claude/rules/architecture-decisions.md). What changed in each version: [`LOGBOOK.md`](LOGBOOK.md).
