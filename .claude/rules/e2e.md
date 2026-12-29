---
paths:
  - "e2e/**"
  - "playwright.config.ts"
  - ".github/workflows/ci.yml"
---
# E2E tests in real browsers (AD-42)

`npm run test:e2e` builds for production, then runs `e2e/` with Playwright in **Chromium** (Chrome, Edge) and **WebKit** (Safari). One browser: `npx playwright test --project=chromium` (add a file name or `-g "name"`), after a production build. First time on a machine: `npx playwright install chromium webkit`. Not part of `npm run check`; in CI it is its own job, which keeps the traces of failed tests for 7 days (`npx playwright show-trace <zip>`).

**What belongs here:** only what jsdom can't show: the built bundle, hydration, cookies and redirects through a real browser, focus and caret, layout, fonts, the enforced page policy, contrast. Everything else stays a Vitest test, which is far faster (`testing.md`).

**How it runs:**
- **On the production build, checked first** (`checkBuild.ts`): no build, a development build or another version's build stops the run. A missing `NODE_ENV=production` once made a "production" check run on a development build.
- **One server per worker, mock backend** (`fixtures.ts`): the mock holds one account and one pending login, so parallel tests on one server would break each other. Every env key is set there, so a developer's `.env` changes nothing, and `API_BASE_URL` points at a closed port. A new env key the server reads goes there too.
- **Every test also fails on** a script error (React reports a hydration mismatch as one), a console error or warning, something the page policy blocks, and a request to another site. Only the browser's own line about a 4xx answer is let through. Import `test` from `./fixtures`, never from `@playwright/test`, or this guard is off.
- A test that causes an error on purpose takes it out of the `problems` fixture (`problems.splice(0)`) and checks it was the only one. `server.output()` is what the server printed.
- `open(page, url)` waits until React has taken over the page. Without it a test acts on server HTML, where a tap is only remembered for later (`before-react.spec.ts` tests that on purpose).
- The server keeps idle connections for 2 minutes (`keepConnections.cjs`): Playwright's WebKit on Windows fails a POST sent while Node closes one.
- Limits are generous (20 s per expectation): on a busy computer one click takes seconds.
- Page width is measured on `body.scrollWidth`: the root has `overflow-x: hidden`, so `documentElement.scrollWidth` never grows and a check on it can't fail.
- No retries: a test that passes only on the second try hides a problem.
- `/about` is left out: it calls another site during SSR.

**Accessibility** (`accessibility.spec.ts`): axe with the WCAG 2.1 A and AA rules on every page, the code step, an error and the account pages. A new page is added to it. It finds about what a machine can (names, contrast, language), not whether a page makes sense with a screen reader, nor that a field's edge can be seen (`form-look.spec.ts` measures that). Text needs 4.5:1 on its background: `--gray-700` or darker on white, never `--gray-600` (3.3:1, fine for an icon).

**Not covered:** real Safari on a phone, the on-screen keyboard, web push (`web-push.md`), the real Go backend.
