---
paths:
  - ".github/workflows/**"
  - "scripts/**"
  - "src/test/ci.test.ts"
  - ".gitleaksignore"
  - "Jenkinsfile"
---
# CI (AD-04)

**Mandatory (owner, 2026-12-28):** a repo isn't done without a CI that runs on its own Git server, and a red job blocks the merge. GitHub Actions runs only for this public repo; a repo on another Git server calls the same scripts from that server's CI (Jenkins, planned for 2027: `Jenkinsfile`). So **every check is a script in `package.json`**, and the CI file only calls it.

| Job | Script | What it catches |
|---|---|---|
| `check` | `lint`, `format:check`, `typecheck`, `test:coverage`, `build`, `check:size` | the code (`npm run check` is the first four), and a page that got too heavy (`build.md`) |
| `e2e` | `test:e2e` | the production build in real browsers (`e2e.md`) |
| `image` | `check:image` | a broken `Dockerfile`, `build.sh` or `deploy.sh`, before a server does. Mock backend, on a copy of the tracked files, so your own `.env` and containers are never touched. Needs Docker; a few minutes |
| `secrets` | `check:secrets` | a password, key or token in **any** commit (gitleaks). Needs Docker and the whole history. Fails too when not one commit could be read: gitleaks itself calls that "no leaks found" (since 1.0.53) |
| `new-repo` | `check:new-repo` | a new repo made from this one that would not install, pass its checks or build (`new-repo.md`; only here, a derived repo has no such job) |
| `audit` (`audit.yml`) | `audit:prod`, `audit:all`, `audit:node`, `audit:image` | a known hole in a package, in Node or in the rest of the Docker image (`build.md`), also weekly |

**`Jenkinsfile`** (since 1.0.69; the shape is the Go backend's): the same scripts one after another, a red one doesn't stop the next, the build is red at the end; weekly on `master` and `production`; a newer push ends the older run, not on `master`, `development` and `production`; a Telegram message when red. A test keeps its list equal to the workflows'. This repo itself runs only on GitHub.
- **Setting it up:** what the machine needs is at the top of the file. On the Git server: a multibranch job, a webhook on push, and both deployed branches locked. Whether that server can refuse a merge on a red build is to be checked there; until then whoever merges looks first.
- **Checked on 2026-12-31** in a throwaway Jenkins (LTS, plugins `workflow-aggregator`, `credentials-binding`, `plain-credentials`) with stand-ins for `npm`, `npx`, `node` and `curl`: order, going on after a red one, the traces kept, the token hidden in the log, the weekly run and the ending of older runs per branch. Not checked: the real scripts on a Jenkins machine, the webhook, a real message.
- It only checks. Deploying from Jenkins is its own decision.

**The workflow files (tested, `src/test/ci.test.ts`):** the token can only read the code and isn't left on disk; every action is pinned to a commit with its version behind it (a tag can be moved to other code); every job has a time limit; a newer push cancels the older run, except on `master`, `development` and `production`. To update an action: `git ls-remote --tags https://github.com/actions/<name>.git`, take the commit of the new version, change both.

**Which branches are locked:** `master` here, which is never deployed. A repo that deploys locks **both** `development` and `production`: production is what users get, and a red development would only be noticed at the release. The release commit and the merge back into `development` (`versioning.md`) go through a branch with a green CI too.

**Blocking a merge is a setting of the Git server, not of these files** (check first that the server can do it). On GitHub: Settings → Branches → rule for `master`, "Require status checks to pass": `check`, `e2e`, `image`, `secrets`, `audit`, `new-repo`, and "Do not allow bypassing". Work then goes to a branch first; once its commit is green, it can be merged.

**When `secrets` fails:** a real secret in a public repo is known from the moment it was pushed. Revoke or change it first; removing it from the code changes nothing. A false alarm (test data) gets a comment on its own line, `gitleaks:allow` and what it is, so a repo made from this one has no false alarm either; one in an old commit goes into `.gitleaksignore` with its fingerprint from the output. Never ignore a whole file or folder.

**Decided against, for now:** CodeQL / Semgrep (one runs only on GitHub, both mostly repeat what Biome, the CSP and the reviews cover); running the browser tests on a schedule (every version in them is pinned, so nothing changes by itself).
**Changed in 1.0.60:** the image scan and the update bot, both declined before. npm is no longer in the image, and it was most of the noise; the scan found three holes in Alpine that had a fix.
