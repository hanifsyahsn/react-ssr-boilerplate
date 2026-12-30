---
paths:
  - "scripts/new-repo.js"
  - "scripts/check-new-repo.sh"
  - "src/test/newRepo.test.ts"
---
# Creating a new repo from the boilerplate

```bash
npm run new-repo -- ../my-app --title "My App" [--short-name "My App"] [--description "What it is for"]
```

Since 1.0.53 (before that a checklist done by hand). `scripts/new-repo.js` copies the tracked files of the current commit, gives them the app's name and version 0.0.1, drops the About demo page and the script itself, writes a new `LOGBOOK.md` and `README.md`, makes the notes for AI tools local (gitignored there), and stages it all on `development`. It commits nothing.

**Ask the owner first:** folder and repo name, one sentence on what the app is for (`--description`: every page without one of its own shows it in link previews), git remote (empty?), title in the browser tab, which backend (derived from the Go backend boilerplate?), served at a sub-path (AD-19), open sign-up or not, does it need push and are there iPhone users (AD-41), another language than English.

**What the script leaves:** it writes them as a list into the new repo, `.claude/rules/boilerplate-alignment.md` (icons, backend, language, push, CI on its own Git server, rules that still speak as the boilerplate). By hand as well: copy `.agent/rules/code-review.md` and an inherited `docs/review/review-backlog.md` (both local); list in `boilerplate-architecture.md` which conditional decisions apply. Never copy `derived-repos.md`.

**Before its first push:** the checks the script names, `test:e2e`, then the app once against the real backend in a browser (title, footer version, login, a protected page, 404, logout, `next`). AD-23 round 1: there is no diff yet, so `PROMPT.md` lists the changed files. Push only on the owner's OK.

**Afterwards, here:** add the repo to the local `derived-repos.md`.

**Keep it working:**
- `npm run check:new-repo` (a CI job) makes a repo and runs its install, checks, build and the search for secrets. It is what finds a test that quietly depends on this repo: its name, its version number, the About page.
- The script changes files by exact text and stops when a text isn't there once. After a change to one of those places, change it there too.
- **Tests of the app never use the About page or the literal app name:** `SITE_NAME`, a page every app has (`/`, the login page, `/account/password` where `next` must survive), or `src/test/fixtureRoutes.tsx`. What is about the About page stands in `src/pages/about/`.
- **No committed file names a file in `.claude/`**, except this repo's `README.md`, `CLAUDE.md` and `LOGBOOK.md`: in a derived repo it isn't in git. Name the decision (AD-xx).
