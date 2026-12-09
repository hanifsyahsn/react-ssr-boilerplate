# Log book

What each version of the boilerplate changed, newest first. One entry per version in `package.json`, added in the same commit as the version bump. Rules: `.claude/rules/versioning.md` (AD-13).

Types: **feature** = something new for users, **enhance** = an improvement to something that exists (or work users don't see), **fix** = a bug fix, **development** = repository housekeeping.

Versions: every commit bumps the **patch**. The boilerplate is never deployed, so it has no releases, minor bumps or tags. Repos created from it name the boilerplate version they started from or ported (`boilerplate 1.0.1`), so this log shows what they still lack. Before 1.0.1 nothing was versioned; those commits start with their AD id (see `git log`).

A repo created from this boilerplate replaces these entries with its own first one.

---

## 1.0.1 · 2026-12-09 · feature · AD-13

- **Every page shows the app version in its footer** ("Version 1.0.1"), also under the error screen of a page that crashed, so a bug report can name the version.
- **`package.json` is the only version source.** webpack puts it into the client and the server bundle alike (SSR and hydration show the same number), and the Docker image is tagged with it. Only the version string goes into the bundle, never the rest of `package.json`.
- **Every commit bumps the patch and adds an entry here**, titled `[type][AD-xx?][x.y.z] summary`.
- 8 new behaviour tests: footer on a page, for a signed-in user and under the error screen; the server-rendered footer; the client and the server webpack config each put the `package.json` version in; the app reads that version; it is a plain `x.y.z`.
