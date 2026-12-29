---
paths:
  - "package.json"
  - "LOGBOOK.md"
  - ".gitignore"
  - "CLAUDE.md"
  - ".claude/rules/**"
---
# Creating a new repo from the boilerplate (checklist)

Written while creating the first server app from boilerplate 1.0.12 (2026-12-10). Derived repo names stay in the local `derived-repos.md`, never here.

**Ask the owner first:** local folder, repo name, git remote (empty?), app title (browser tab) and full name, start version + branch (default `0.0.1` on `development`: patch per change, first release `0.1.0`, `1.0.0` at go-live, AD-13), fresh history or the boilerplate's (default fresh), which demo pieces to drop (About page: yes by default; `MOCK_AUTH`: keep, off unless set), served at a sub-path (AD-19), open sign-up or not, which backend (derived from the Go backend boilerplate?).

**Copy:** `git archive <commit> | tar -x -C <folder>` (tracked files only: no `.env`, `node_modules`, `dist`, `docs/review/`, `.agent/`). Copy locally (gitignored there): `.agent/rules/code-review.md`, `docs/review/be-API.md` (or the new backend's own `API.md`), `docs/review/review-backlog.md` with a line "inherited from boilerplate x.y.z"; empty `REVIEW.md`, `history/`. Never copy `derived-repos.md`. `git init -b development`.

**Rename:** `package.json` `name` / `version` / `description` and the same two in `package-lock.json` (top level and `packages[""]`); the app's name in `src/pageTitle.ts` (`SITE_NAME`, the end of every page's title) and its assertions ("SSR Boilerplate" in `src/server/app.test.ts`, `PageChange.test.tsx`, `e2e/accessibility.spec.ts`); `<html lang="en">` in `src/server/render.tsx` when the app is in another language (then the pages' `title` in `src/routes.ts` too); the "boilerplate" wording in `src/server/mockAuth.ts`.

**Icons:** replace the placeholders in `public/` (sizes in `icons.md`) and set `name`, `short_name` and the colours in `public/manifest.webmanifest`; `name` equals `SITE_NAME`.

**Drop the About page** (it fetches jsonplaceholder.typicode.com during SSR, an outside call from a production server): delete `src/pages/about/`; remove it (its `lazyPage` line and its entry) from `src/routes.ts` and the nav in `src/pages/App.tsx`; in `src/store/index.ts` remove `about` / `fetchAbout` and give the generic `items` a reducer (`itemsLoaded`); update `makeStore` in `src/test/render.tsx`; empty `CONNECT_ORIGINS` in `src/server/csp.ts` (it imports `ABOUT_URL`, so typecheck fails until then) and drop the origin from `csp.test.ts`. The server's `fetchData` contract is tested through `src/test/fixtureRoutes.tsx`: point its fixtures at `items` and move the About-based tests of `app.test.ts` there ("fetchData runs before render", "escapes `<` in the inlined state") as fixture pages; drop the About-only ones (encoded `/%61bout`, "data API down"). Tests that only needed a public page (`resumeSession`, `securityHeaders`, `App`, `App.errorBoundary`) use `/`; where `next` must survive, use a protected page (`/account/devices`), since `/` is never carried as `next`. Lint catches the unused `vi` import left in `App.test.tsx`.

**Web push (AD-41):** shows nothing until the backend offers it. A backend without it answers one 404 per page load of a signed-in user; to avoid that, remove `WebPushProvider` / `PushCard` from `App.tsx` and `PushSetting` from the devices page. The default notification title is in `src/serviceWorker/pushWorker.ts`. **Discuss with the owner at creation:** does this app need push, and are there iPhone users? Android, Safari and a click on a real notification were never tested: do it before push is released to users, and put it in the new repo's `boilerplate-alignment.md` (list: `web-push.md`, "Not covered").

**Docs and rules (rules are local there: derived repos gitignore `.claude/` and `.agent/`):**
- `.gitignore`: replace the `derived-repos.md` line with `.claude/`.
- `LOGBOOK.md`: replace with its own header (deploying flow) and a first entry naming `boilerplate x.y.z` + commit.
- `CLAUDE.md`: overview line (app name, backend, created from boilerplate x.y.z); "Always": patch per change on `development`, minor + tag per release, boilerplate decisions binding; index: drop `architecture-decisions.md` and `derived-repos.md`, add `boilerplate-architecture.md` and `boilerplate-alignment.md`.
- Delete the copy of `architecture-decisions.md` (it goes stale; the register lives here). Write `boilerplate-architecture.md` (template: server app M's; which conditional ADs apply now, which don't yet) and `boilerplate-alignment.md` (conditional decisions not needed yet, e.g. AD-34 before the first dialog; anything built here later).
- `versioning.md`: the deploying-repo flow instead of "patch only"; `client-state-api.md`, `testing.md`, `ssr-server.md`, `images.md`: lines that mention About or speak as the boilerplate.
- `.agent/rules/code-review.md`: title, the exact rule-file list, "pending AD" and other stale do-not-flag lines, the backend contract's source.

**Environment:** `.env` per machine / server from `.env.example`. Production (`npm start` included) refuses to start without `API_BASE_URL`, and with `MOCK_AUTH=true` unless `ALLOW_MOCK_AUTH_IN_PRODUCTION=true` is set too (AD-39). The page CSP is enforced from the start (AD-40), so leave `CSP_REPORT_ONLY` out and add an outside origin to `csp.ts` in the change that first uses it. CI is mandatory (AD-04, `ci.md`), but the workflows run only on GitHub: on another git server call the same scripts from its CI, the audit's weekly run included, and make a red job block the merge into `development` and `production` there. Until a runner exists the repo isn't done (an item in `boilerplate-alignment.md`): run `npm run check`, the build, `test:e2e`, `check:image`, `check:secrets` and `audit:prod` locally before each push.

**Verify, then commit:** `npm ci`; `npm run check`; break something a moved test guards and see it fail; `NODE_ENV=production npm run build` (a build without it is a dev bundle: `isDev` is fixed at build time); headless Edge against the production build in mock mode (both mock flags, AD-39) and against the backend (title, footer version, no About link, login, a protected page, 404, 414, logout, `next`). AD-23 round 1: no diff exists yet, so `PROMPT.md` lists the changed files. Commit `[development][0.0.1] Create from boilerplate x.y.z`; push only on the owner's OK.

**Afterwards, here:** add the repo to the local `derived-repos.md`; add it to the derived-repo lists in the other repos' `boilerplate-architecture.md` when they are next touched.
