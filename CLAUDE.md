# CLAUDE.md

Hand-rolled React SSR boilerplate (no Next.js): one Express server renders the HTML (React 19 + React Router v7 + Redux Toolkit) and serves the client bundle; Redux state goes from server to client through `window.__PRELOADED_STATE__`. TypeScript, built with webpack + Babel.

Detailed knowledge lives in `.claude/rules/` and loads only when you touch the matching files (see the index below). Keep this file short.

## Commands

```bash
npm test              # all unit + integration tests (must pass before every commit)
npm run test:watch    # watch mode
npm run test:coverage # tests + coverage (coverage/index.html); fails below the thresholds in vitest.config.mts
npm run lint          # Biome linter; warnings fail (lint:fix applies safe fixes)
npm run format        # Biome formatter writes; format:check only looks
npm run check         # lint + format:check + typecheck + test:coverage, which is what CI runs (plus build)
npx vitest run src/pages/login     # one folder/file; add -t "name" for one test
npm run test:e2e      # production build + tests in Chromium and WebKit (AD-42); own CI job, not in check
npm run audit:prod    # dependency audit (AD-38), audit:all: also the build tools, critical only, audit:node: a hole in the image's Node (AD-36), audit:image: in the rest of the image (needs Docker). Own CI workflow, also weekly; need the network, so not in check
npm run check:size    # production build of the client, then what a visitor downloads against scripts/size-budget.json (build.md)
npm run check:image   # Docker image built, deployed and checked on the mock; check:secrets: no secret in any commit (ci.md). Own CI jobs, need Docker
npm run measure:load  # how many visitors one server process can take, on this computer (load.md); by hand, not in CI
npm run new-repo -- ../my-app --title "My App"   # new repo from this one (new-repo.md); check:new-repo proves it works, own CI job
npm run dev           # webpack watches client+server, runs dist/server/server.js and starts it again on change (build.md)
npm run build         # production bundles of client + server into dist/, whatever NODE_ENV says
npm start             # production server (run build first)
./build.sh && ./deploy.sh  # Docker image + deploy on a server (docker-deploy.md)
```

`.env` (copy `.env.example`, never commit `.env`): `API_BASE_URL` (the backend `/api/*` is proxied to, path unchanged), `MOCK_AUTH` (`true` = built-in mock session endpoints, runs without the backend; in production, `npm start` included, it also needs `ALLOW_MOCK_AUTH_IN_PRODUCTION=true`, AD-39), `LIVE_RELOAD` (`auto` | `prompt` | `off`), `CSP_REPORT_ONLY` (`true` = the page CSP only reports, AD-40; default: enforced), `METRICS_ADDRESS` (`:9091` = metrics for Prometheus on a port of their own; default: off, `metrics.md`), `PORT` (default 3000). Docker deploy adds `APP_NAME`, `COMPOSE_PROJECT_NAME`, `LOCAL_PORT`, `DOCKER_NETWORK`.

## Always

- **Tests are mandatory.** Every behaviour change ships with behaviour tests in the same change, and CI enforces coverage thresholds. Details: `.claude/rules/testing.md`.
- **Every commit bumps the patch** (`npm version x.y.z --no-git-tag-version`), adds a `LOGBOOK.md` entry, and is titled `[<type>][AD-xx?][x.y.z] <summary>`. No releases or tags here (AD-13, `.claude/rules/versioning.md`).
- **Knowledge goes into rules, not this file.** See `.claude/rules/knowledge-as-rules.md`.

## Rules index (`.claude/rules/`)

| File | Loads when touching | About |
|---|---|---|
| `knowledge-as-rules.md` | always | how to store project knowledge without wasting context |
| `testing.md` | `src/**`, `vitest.config.mts` | test policy, stack, helpers, layers |
| `e2e.md` | `e2e/**`, `playwright.config.ts`, CI workflow | AD-42: tests in real browsers on the production build, accessibility checks |
| `ssr-server.md` | `src/server/**`, `src/routes.ts`, `src/client/index.tsx`, `src/pages/App.tsx`, `src/types/routing.ts`, `src/config/**` | request flow, routing, redirects, live reload, hydration, AD-29 runtime config, AD-40 page CSP, AD-43 log lines, request ids, browser error reports |
| `metrics.md` | `src/server/{metrics,startupEnv,requestLog}*`, `docker-compose.yml`, `.env.example` | numbers for Prometheus and Grafana: what is counted, label rules, own port, off by default |
| `client-state-api.md` | `src/store/**`, `src/service/**`, `src/client/**`, `src/pages/**`, `src/enums/**` | Redux state, auth, API client, data fetching pattern |
| `build.md` | `webpack.*.js`, `babel.config.js`, `postcss.config.js`, `tsconfig.json`, `package.json`, `scripts/**`, CI workflows | bundle split and toolchain, AD-36 Node version, AD-38 dependency audit |
| `ci.md` | CI workflows, `scripts/**`, `.gitleaksignore` | AD-04: what CI checks, pinned actions, blocking a merge, a secret that was found |
| `linting.md` | `src/**`, `biome.json`, `package.json`, CI workflow | Biome linter and formatter: decision (why not ESLint), rules, suppressions, line endings |
| `architecture-decisions.md` | rules, configs, `src/{server,client,service}/**` | register of binding decisions AD-xx (global / conditional / optional), status and reference implementation |
| `code-review.md` | rules, `CLAUDE.md`, `.agent/**`, `docs/review/**` | AD-23: read-only review (agy, else `/code-review`), a/b/c stop rule, "safe for production" gate, reviewer rules template |
| `derived-repos.md` | rules, configs, CI, `src/server/**` | **local only (gitignored)**: derived repos, reference labels, how to propagate a change |
| `password-input.md` | `src/pages/**`, `src/components/**`, `src/**/*.css` | AD-24: shared show / hide password button, binding behaviour, required tests + real-browser check |
| `login-otp.md` | `src/pages/login/**`, `src/service/authApi*`, `src/server/mockAuth.ts`, `src/server/authRoutes*`, `src/store/**`, `src/types/auth.ts` | AD-26: login step 2 (email OTP code, BE decision 0023): flow, decisions, where it lives |
| `page-data.md` | `src/pages/**`, `src/hooks/**`, `src/types/routing.ts`, `src/server/{pageData,app}*`, `src/service/apiReader.ts` | a page's data on the server and in the browser: `fetchData`, `usePageData`, time limit, a record that doesn't exist |
| `auth-pages.md` | `src/pages/{login,forgot-password,reset-password,register,verify-email,change-password,devices}/**`, `src/service/{authApi,newPassword,session,deviceName,loginNext}*`, `src/client/PrivateRoute*`, `src/hooks/**`, `src/server/{mockAuth,authRoutes}*` | auth pages beyond login (forgot / reset password, sign up + verify email, change password, device list, back to the page after login so far): shared pieces, decisions, mock, order of the next ones |
| `layers.md` | `src/components/{layers,loading}/**`, `src/hooks/**`, `src/pages/App.tsx`, `e2e/layers*` | AD-34: shared dialog, confirm dialog and menu, one closing rule, what is behind a layer is out of reach |
| `web-push.md` | `src/serviceWorker/**`, `src/service/{webPush,pushApi}*`, `src/components/web-push/**`, `src/pages/devices/**`, `webpack.client.js` | AD-41: push notifications: service worker, opt-in card, switch, life cycle, backend contract |
| `load.md` | `scripts/measure-load.js`, `src/server/{apiProxy,render,app}*` | how many visitors one process can take, what was measured, the first limit |
| `docker-deploy.md` | `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `*.sh`, `.env.example`, `src/server/{server,shutdown,healthz}.ts*` | AD-18 / AD-15: one committed set of Docker files, `.env` per server, UID 10001, loopback port, `/healthz`, graceful shutdown, optional blue-green |
| `versioning.md` | `package.json`, `LOGBOOK.md`, `src/version.ts`, `webpack.*.js`, `vitest.config.mts` | AD-13: version source, footer, commit titles, LOGBOOK, patch only here, release flow in deploying repos |
| `fonts.md` | `src/**/*.{css,tsx}`, `src/server/render.tsx`, `src/assets/**`, `webpack.*.js` | AD-35 (optional default): UI text in a system stack (`--font-sans`), codes in JetBrains Mono (`font-mono`), self-hosted + hashed + SHA-checked, never from a font CDN |
| `css-older-browsers.md` | `src/**/*.css`, `postcss.config.js` | AD-14 (boilerplate since 1.0.12): PostCSS flattens nesting + media ranges; newer units (`dvh`, `cqi`...) need a hand-written fallback; tests check every stylesheet |
| `new-repo.md` | `scripts/new-repo.js`, `scripts/check-new-repo.sh`, `src/test/newRepo.test.ts` | creating a new repo from this one: the command, what to ask first, what it leaves, what keeps it working |
| `icons.md` | `public/**`, `webpack.public.js`, `src/server/render.tsx` | favicon, app icons, web app manifest: placeholders to replace, sizes, what installing changes |
| `form-look.md` | `src/**/*.css`, `src/pages/**`, `src/components/**` | the plain look every field, button, link and heading gets, why it stands in a layer, contrast and size limits, porting |
| `page-shell.md` | `src/pages/App.tsx`, `src/pageTitle.ts`, `src/routes.ts`, `src/components/page-change/**` | title per page, `<main>`, skip link, what a page change inside the app does (title, scroll, focus) |
| `images.md` | `src/**/*.{tsx,css}`, `public/**`, `src/assets/**` | fast image delivery plan (not implemented yet) |
