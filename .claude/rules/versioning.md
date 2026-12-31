---
paths:
  - "package.json"
  - "package-lock.json"
  - "LOGBOOK.md"
  - "src/version.ts"
  - "src/types/global.d.ts"
  - "webpack.*.js"
  - "vitest.config.mts"
---
# Versioning (AD-13)

- **One source:** `package.json` `version`. Every commit bumps it in the same commit: `npm version x.y.z --no-git-tag-version` (also updates `package-lock.json`; commit both).
- **Into the app:** webpack `DefinePlugin` puts `__APP_VERSION__` into **both** bundles (one value, so SSR and hydration agree), Vitest's `define` does the same for tests. Code reads `APP_VERSION` from `src/version.ts`. Never import `package.json` into client code: the whole file (dependency list too) would ship in the bundle. `src/test/appVersion.test.ts` fails when a webpack config loses the define (the bundle would throw `__APP_VERSION__ is not defined`, and nothing else notices).
- **Shown** as `Version x.y.z` in the footer of every page (`src/pages/App.tsx`), outside the error boundary so a crashed page still names its version. The Docker image tag is the same version (`docker-deploy.md`).
- **Commit title:** `[<type>][<ticket>?][x.y.z] <summary>`. Types: `feature` (new for users), `enhance` (improves what exists, or work users don't see), `fix`, `development` (repo housekeeping), `release` (deploying repos only). Ticket slot here: the AD id when the change builds or changes an AD (`[feature][AD-13][1.0.1] ...`), otherwise left out; never a derived repo's ticket number (public repo). Derived repos put their own ticket there.
- **Boilerplate: patch only.** Every commit bumps the patch (1.0.1, 1.0.2, ...). No releases, no minor bump, no tags: it is never deployed (owner, 2026-12-09).
- **Repos that deploy** (server apps, static sites): patch per change on `development`; a release to production bumps the minor in its own commit `[release][x.y.0] bump version` with an annotated tag `vx.y.0`, then `development` merges production back so its next commit is `x.y.1`. Major only for big milestones (go-live). Full 10-step flow: static site P's `CLAUDE.md` (local `derived-repos.md`).
- **`LOGBOOK.md`:** every bump adds one entry at the top, in the same commit: `## x.y.z · YYYY-MM-DD · type · AD-xx` (or the ticket), then a few plain-language bullets: what changed for whom, why, and the behaviour tests added. This one is public: labels only, never a derived repo's name. Internal apps keep their own; a new repo from the boilerplate replaces these entries with its own first one.
- **Derived repos name the boilerplate version** in the LOGBOOK entry (or, without a LOGBOOK, the commit message) that creates the repo from the boilerplate or ports a boilerplate change: `boilerplate 1.0.1`. The boilerplate's LOGBOOK then shows what changed since.
- Commits before 1.0.1 have no version (`package.json` said 1.0.0 throughout); their titles start with the AD id.
- **Must open tabs take this release?** Then set `MINIMUM_VERSION` (`src/minimumVersion.ts`) to its version in the same commit (`ssr-server.md`, "Live reload"). A test refuses a minimum above the app's own version.
