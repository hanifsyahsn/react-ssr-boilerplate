# Log book

What each version of the boilerplate changed, newest first. One entry per version in `package.json`, added in the same commit as the version bump. Rules: `.claude/rules/versioning.md` (AD-13).

Types: **feature** = something new for users, **enhance** = an improvement to something that exists (or work users don't see), **fix** = a bug fix, **development** = repository housekeeping.

Versions: every commit bumps the **patch**. The boilerplate is never deployed, so it has no releases, minor bumps or tags. Repos created from it name the boilerplate version they started from or ported (`boilerplate 1.0.1`), so this log shows what they still lack. Before 1.0.1 nothing was versioned; those commits start with their AD id (see `git log`).

A repo created from this boilerplate replaces these entries with its own first one.

---

## 1.0.69 · 2026-12-31 · development · AD-04

**A repo on another Git server gets its CI too: a `Jenkinsfile`**

- It runs the same scripts as the workflows on GitHub, one after another. A red one doesn't hide the next, and the build is red at the end, with a message on Telegram.
- Weekly as well, on `master` and `production`: a hole in a package or in the image becomes known without a change.
- What the machine needs stands at the top of the file. It only checks, it deploys nothing.
- Tried in a throwaway Jenkins with stand-ins for the commands. The first run on a real one is still to come.
- **For every derived repo on another Git server:** take the file over; nothing has to be changed in it.
- Nothing in the app itself changed, so no review round. Tests: 2 more.

---

## 1.0.68 · 2026-12-31 · development

**How many visitors one server can take is measured now**

- New: `npm run measure:load` starts the production build with a stand-in backend and asks as fast as it can.
- **Result on a developer laptop:** about 450 to 1,700 pages a second and 380 to 1,000 `/api` calls, from one process, with none failing. A backend that takes 3 seconds holds up only the pages that ask it.
- Found: the `/api` proxy opens a new connection to the backend for every call, which is its first limit. Left as it is: far above what an internal app needs, and keeping them open has traps of its own. What to do when an app gets there is written down.
- **For every derived repo:** optional; worth a run before an app is opened to the public.
- Nothing in the app itself changed, so no review round. Tests: 3 more.

---

## 1.0.67 · 2026-12-31 · feature · AD-18

**A deploy without a moment away, for apps that need it (blue-green)**

- **New, off by default: `DEPLOY_STRATEGY=bluegreen` in a server's `.env`.** The new version starts next to the running one, and nginx sends visitors to it only once it answers with its version. The old one finishes its requests and is kept, stopped.
- **`./deploy.sh rollback`** goes back to it in seconds.
- A version that doesn't start, or a wrong `.env`, no longer takes the site down with this setting: the old one never stopped.
- It needs two more free ports and one change to nginx on the server; the steps are in `.env.example`. The script checks them first and changes nothing when one is missing.
- **Without the setting a deploy goes as before**, with one difference: when Docker can't start the container at once (the port of the one before isn't free yet), it tries once more after 3 s.
- **For every derived repo:** optional; `deploy.sh`, `docker-compose.yml` and `.env.example` go together.
- Tests: `npm run check:image` deploys with real containers while requests keep coming, and every one must be answered: first deploy, the two taking turns, going back, and deploys that fail in five ways. nginx itself is a stand-in there. Each of 11 rules was broken once to see the check fail.
- Existing test that changed: the one on what `check-image.sh` must not take from the shell now reads the settings out of `docker-compose.yml` and `deploy.sh` instead of a fixed list.
- Not tested: a real nginx, and the second try after 3 s.
- Review (AD-23, Neon high): round 1: three findings (a change to nginx's file that couldn't be written still stopped the old version; another app's file on the same server passed for this one's; a rollback could pick a much older version), fixed with its remarks; round 2: nothing found.
- Corrected: the numbers of tests in the entries of 1.0.65 and 1.0.66.

---

## 1.0.66 · 2026-12-31 · enhance

**While developing, a save shows in the open tab without a refresh**

- `npm run dev` swaps a saved component or stylesheet in the open tab in one to two seconds. What was typed in a form stays, also after a mistake in the code was mended.
- What can't be swapped refreshes the page as before: the store, the routes, a page file that exports more than its component, and the server's own code.
- **Nothing changes for visitors:** all of it is in `webpack.hot.js`, which only `npm run dev` reads, and the browser tests refuse a production build with any of it inside.
- Two packages for development: `@pmmmwh/react-refresh-webpack-plugin` and `react-refresh`.
- **For every derived repo:** optional, it only makes developing nicer.
- Tests: 25 more; four of them run `npm run dev` with an open tab, in a copy of the project. Each of 17 rules was broken once to see its test fail.
- Review (AD-23, Neon medium): round 1: two findings (update files the browser could keep for a year; an undo during a swap was missed), fixed with its two remarks; round 2: nothing found, one remark about a test, fixed.

---

## 1.0.65 · 2026-12-31 · feature

**A release can require open tabs to refresh**

- Until now a tab left open while a new version came out got a notice with "Refresh" and "Later". That stays, for an ordinary release.
- **New: `MINIMUM_VERSION` in `src/minimumVersion.ts`.** A tab from an older version gets a dialog over the whole page with only "Refresh". Set it, in the release's own commit, when an open tab must not go on: the API changed in a way the old page can't handle, or a security fix. Who skipped that release and is still on an older one has to refresh too.
- The page never reloads by itself: the visitor presses the button, and is told that what isn't saved here is lost.
- It takes up to 5 minutes, or until the visitor comes back to the tab, as with the notice. A tab opened before this version only knows the notice. `LIVE_RELOAD=off` turns both off.
- **For every derived repo:** take it over before the first release that needs it, since only tabs opened after that know the dialog.
- Existing tests that changed: the question the page asks carries its version now (`/__livereload?v=1.0.65`), and the browser tests run with the notice on, as production does.
- Tests: 24 more, one of them in each real browser; each of 19 rules was broken once to see its test fail.
- Review (AD-23, Neon medium): round 1: nothing that had to be fixed; its six remarks fixed anyway (a menu left open took the first click on Refresh in Safari); round 2: one remark about a late answer, fixed; round 3: nothing found.

---

## 1.0.64 · 2026-12-31 · fix · AD-18

**What went wrong is no longer shown, or left, as if it went right: a logout, a session check, a deploy**

- **A logout that doesn't reach the server** says "you are still signed in, please try again". Before, the page looked signed out while the cookies were still there: on a shared computer the next one could go on as that user. The page is covered while it runs.
- **A backend that is down no longer looks like a sign-out.** A page that needs a sign-in offers "Try again" instead of the login page, and push notifications stay on. Only the backend's word that the session is over leads to login.
- **`deploy.sh` goes back to the version before** when the new one doesn't come up, and still ends with an error. It can't undo a wrong `.env`: both versions read the same file.
- **A request may take 15 s to finish when the server stops** (was 5). An idle server stops as fast as before.
- **A wrong password no longer signs out whoever is signed in** in that browser: the login page is open to them too, and their session went on.
- **Fixed on the way:** a session check that failed at once (offline) could change the page before React had taken it over; React then threw the server's page away and drew it anew. The check runs after that moment now.
- The two calls the server makes for the session follow no redirect, so a visitor's cookies never go anywhere else.
- **For every derived repo with a sign-in:** the first two points, the wrong password and when the check runs (`src/client/index.tsx`); with these Docker files: `deploy.sh`.
- Existing tests that changed, because the rule did: a failed logout (store, and the push subscription), a failed session check and a failed login (store).
- Tests: 22 more, two of them in each real browser; each of 19 rules was broken once to see its test fail. `npm run check:image` deploys two versions that don't start and looks whether the old one is back.
- Review (AD-23, Neon high): round 1: three findings (the wrong password; the focus after "Try again"; a second failure a screen reader didn't hear), fixed with two of its three remarks; round 2 (medium): one, when the session check runs, fixed; round 3 (medium): nothing found.

---

## 1.0.63 · 2026-12-31 · fix · AD-38

**No 502 now and then behind nginx, and the build tools are audited too**

- Node closes a connection after 5 idle seconds. nginx keeps its connections to the app for 60 s (by default since 1.29.7) and may send the next request on one that is just closing: a 502. The server keeps them for 65 s now.
- The redirects of a page to the login page or another address say `no-store`: some proxies keep a 302 that says nothing.
- `npm run audit:all`, in the CI and weekly: a critical advisory in any package fails, also in a build or test tool, which is where a package that was taken over would run.
- The end-to-end tests run on the server as it is; their own setting for idle connections is gone.
- **For every derived repo:** the first line matters most (`server.keepAliveTimeout` in `server.tsx`).
- Looked at and left: the metrics' port is not closed at a stop. The process ends by itself, and until then the last numbers can still be read.
- Tests: 7 more; each of 7 rules was broken once to see its test fail. A connection idle for 62 s was used again on the production build.
- Review (AD-23, Neon medium): round 1: nothing found.

---

## 1.0.62 · 2026-12-31 · feature · AD-17

**A slow endpoint can have a longer time limit than the others**

- Every `/api` call got 30 s before the visitor saw "not responding", also one the backend itself gives longer, such as a PDF. An endpoint's line in `src/server/apiAllowlist.ts` may now carry `timeoutMs`; all others keep the 30 s, and so does the boilerplate itself.
- The browser gives up after 40 s, and nginx after 60: a longer limit needs theirs raised too (`ssr-server.md`).
- **For derived repos with a backend:** only when a call takes over 30 s before it answers.
- Tests: 7 more; each of 6 rules was broken once to see its test fail.
- Review (AD-23, Neon medium): round 1: nothing found; of its 2 remarks one became a sentence in a comment, one was declined.

---

## 1.0.61 · 2026-12-31 · fix · AD-40

**Older Safari changes pages inside the app again, and `npm run build` always makes the production bundles**

- Safari before 15.4 doesn't know `'strict-dynamic'`, so the page policy kept it from loading the next page's file: every click on a link became a whole page load, with an error in the log. webpack now puts the nonce on that tag too.
- `npm run build` without `NODE_ENV=production` made development bundles, which `npm start` then served. The scripts set it themselves now; only `npm run dev` makes development ones.
- The line `dotenv` printed at every start is gone from the log.
- `check:image` says what is wrong when the login page names no files; it ended without a word.
- Tests that could fail by chance: the shared refresh of three requests, and the errors on purpose in WebKit. Both wait now for what they need.
- **For every derived repo:** the nonce line in `src/client/index.tsx` when it has the page policy and a file per page; the two build scripts.
- Tests: 5 more, one of them in Chromium and WebKit; each rule was broken once to see its test fail.
- Review (AD-23, Neon medium): round 1: nothing found, its 2 remarks are done (a test that could not fail, which tag the nonce comes from); round 2, over that change: clean.

---

## 1.0.60 · 2026-12-30 · enhance · AD-38

**The whole Docker image is checked for known holes, and a bot tells of newer versions**

- `npm run audit:image` builds the image and looks for holes that have a fix, in Alpine's packages and in Node: on every push and weekly. The first run found three in `busybox`, because the pinned base image lags behind Alpine. The build takes Alpine's fixes now.
- Two holes are left that nobody has a fix for yet (`busybox`, OpenSSL). They are named in the output and don't block.
- Dependabot opens pull requests every Monday, for versions at least a week old. It merges nothing.
- Both had been declined in 1.0.39; `ci.md` says what changed.
- **For every derived repo with Docker:** take the script and the `apk upgrade` line; the server that builds must reach `dl-cdn.alpinelinux.org`. The bot works only on GitHub.
- Tests: 22 more; each of 10 rules was broken once to see its test fail.
- Review (AD-23, Neon medium): round 1: nothing found; its 2 small remarks, about the script and a test, are done.

---

## 1.0.59 · 2026-12-30 · enhance · AD-04

**A change that makes the pages heavier than agreed is stopped by the CI**

- `npm run check:size` measures what a visitor really downloads: what every page loads (115.6 kB now, 125 allowed) and each page's own code (2.8 kB for the largest, 5 allowed). The numbers stand in `scripts/size-budget.json`.
- webpack's own warnings about sizes are off: they looked at the files before compression and were always there.
- **For every derived repo:** take the script and the step in the CI, and set your own numbers.
- Tests: 7 more; each of 7 rules was broken once to see its test fail.
- Review (AD-23, Neon medium): round 1: nothing found.

---

## 1.0.58 · 2026-12-30 · enhance · AD-34

**Behind an open dialog or the loading overlay nothing can be used any more, by keyboard and screen reader either**

- The overlay used to stop the mouse only: Tab and Enter still reached the page under it.
- After a request the focus is back where it was. It used to get lost whenever the button that sent the form was off meanwhile.
- "Reduce motion" on the device: the word "Loading…" instead of the turning circles.
- **For every derived repo:** code that moves the focus by itself calls `focusInReach(element)`: under a dialog or the overlay `focus()` does nothing, without an error (`layers.md`).
- **Fixed in the check of the image** (1.0.57): it refused a container with every lock in place on a computer with an older Docker set-up (cgroup v1), and its try to run a program from `/tmp` could never succeed, so it proved nothing. The image itself was right.
- A test of `npm run dev` failed once on a busy computer: it saved a file before webpack could be watching. It waits a moment now.
- Tests: 17 more, and 6 in each real browser; each of 18 rules was broken once to see its test fail, and seven containers with one lock missing were refused.
- Review (AD-23, Neon medium): round 1: four findings on where the focus goes, solved by one list of layers; round 2: one more of the same kind, fixed; round 3: nothing found.

---

## 1.0.57 · 2026-12-30 · enhance · AD-18

**Whoever breaks into the app finds a container where nothing can be written, installed or gained**

- The container's files are read-only, the app has none of root's rights and can't gain any, and it can start 200 processes at most.
- npm, yarn and corepack are gone from the image after they have done their work.
- **For every derived repo with Docker:** an app that writes a file needs a `tmpfs` for that folder (`docker-deploy.md`). Look for uploads and exports first, then try it on the development server.
- No memory limit yet: the right one can only be read from the metrics of a running app.
- Tests: `npm run check:image` tries each of these in the running container; six containers with one lock missing were all refused.
- Review (AD-23, Neon medium): round 1: nothing found; its 3 small remarks, about the check and the text of the rule, are done.

---

## 1.0.56 · 2026-12-30 · enhance · AD-43

**An error in a visitor's browser is logged with our own file and line**

- Before, the log said `bundle.92bae702.js:1:4821`, and finding out what that is took a build of that version by hand. Now it says `src/pages/login/LoginPage.tsx:120:9`, in Chromium and WebKit alike.
- The build keeps the source maps it needs in `dist/source-maps`, apart from the public files and without the text of our code. The image check fails when one of them can be fetched.
- Errors of the server itself name our files too (Node's `--enable-source-maps`), in production and in `npm run dev`.
- An error nobody caught on the server is now a log line like every other, before the process ends and Docker starts it again. Before, it was plain text that a log collector doesn't recognise.
- **For every derived repo:** the start command has a new flag, in the `Dockerfile` too.
- **webpack 5.114.5**, for every repo on 5.114: its new minifier lost the places of half the login page, and the release notes name worse (lost calls, a wrong `this`). Nothing broken was seen here.
- **Fixed in the tests of 1.0.55:** one more of them failed in a new repo whose description has a `&`; the CI job `new-repo` found it.
- Tests: 12 more, and two in each real browser: from a click to the log line, and that the maps cover the built files from start to end; each of 14 rules was broken once to see its test fail.
- Review (AD-23, Neon medium): round 1: nothing found.

---

## 1.0.55 · 2026-12-30 · feature

**A page about one record is named after it, in the tab and where its address is shared**

- `usePageHead({ title, description })`: the note of `/notes/7` can call its page "Minutes of Monday" instead of "Note". It is in the first HTML when the server had the data, else as soon as the browser has it.
- Every page now has a description, and the tags a chat reads for a link preview. A page without its own shows one sentence about the app (`SITE_DESCRIPTION`; `npm run new-repo` fills it in from `--description`).
- A page that needs a login still shows only the login page's name in a preview: whoever makes the preview isn't signed in, so nothing private gets out.
- A page can answer with any status now (`context.status`, e.g. 410); before, everything but 404 went out as 200.
- **For every derived repo:** `htmlDocument` needs a `description`, the manifest has one too.
- Tests: 18 more; each of 12 rules was broken once to see its test fail. No existing test changed its meaning.
- Review (AD-23, Neon medium): round 1 found one mistake, in a test only: it failed in a new repo whose description has a `&`. Fixed, with two small remarks.

---

## 1.0.54 · 2026-12-30 · feature

**Numbers for Grafana: how many requests, how fast, what fails**

- `METRICS_ADDRESS=:9091` turns on `GET /metrics` for Prometheus. **Off by default:** without the key nothing is counted and no port is opened.
- Counted: requests and their time per page and per endpoint, the time React needs per page, failed session checks, pages without their data, pages that broke, errors and policy violations reported by browsers, memory, CPU and event loop delay. The first ones have the Go backend's names, so one dashboard reads both.
- No path, address, user or id is ever in them. They have a port of their own that `docker-compose.yml` doesn't publish: only containers on the app's Docker network reach it.
- A wrong `METRICS_ADDRESS` stops the start and names the key. **Fixed on the way:** when the app's own port was taken, the server said "running" and then ended without a word; now it says why and exits with code 1.
- New package: `@prometheus-io/client`, Prometheus's own (`prom-client`, better known, is deprecated).
- Tests: what is counted and under which name, nothing a visitor sent in the output, off by default, never on the port visitors reach, a taken port. 24 breaks on purpose all seen. `check:image` reads the metrics from another container.
- Review (AD-23, Neon high): round 1 found one bug: a visitor who left very early stayed "in flight" for ever, and was missing in the request log too. Fixed for both, with six small notes. Round 2: nothing.

---

## 1.0.53 · 2026-12-30 · development · AD-04

**One command makes a new app from this repo, and CI proves it works**

- `npm run new-repo -- ../my-app --title "My App"`: a repo with its own name, version 0.0.1 and a fresh history, without the About demo page. Before, this was a long list of steps done by hand. Everything is staged, nothing is committed.
- A new CI job, `new-repo`, makes such a repo on every push and runs its install, every check, the build and the search for secrets. Its first runs found a test that failed at version 0.0.1 and three made-up test values that would have turned every new repo's CI red.
- **The search for secrets could pass without looking:** when gitleaks can't read the history it still says "no leaks found". Now that fails.
- The app's tests no longer use the demo page or the literal app name, so removing the page breaks none of them. Comments name a decision (AD-xx), not a rule file.
- Tests: 29 for the script and the search for secrets; each of 11 rules of the script was broken once to see its test fail. On a repo made this way 1,537 unit tests and all 78 browser tests in Chromium passed.
- Review (AD-23, Neon medium): round 1 found nothing in normal use, 6 small remarks, all taken; one was a test that could not fail.

---

## 1.0.52 · 2026-12-30 · development

**One way to write code, checked by CI**

- Biome now formats too (AD-02): `npm run format` writes, `npm run format:check` is part of `npm run check` and CI. 4 spaces, lines up to 120. TypeScript, JavaScript and CSS; Markdown, YAML and JSON are left alone.
- **Every text file has LF line endings** on every computer (`.gitattributes`); before, Windows and CI had different ones.
- Nothing else changed: the production build from before and after has the same scripts, byte for byte, and the same 1,109 lines of CSS except for capital letters in two colours. Two tests that read code as text now allow a line break.
- **For every derived repo:** take this as a commit of its own, before anything newer (`linting.md`, "Formatting").
- Review: none, no line does anything else than before (AD-23 looks at code that changes).

---

## 1.0.51 · 2026-12-30 · enhance

**An open tab no longer holds a connection to the server all day**

- The banner "A new version is available." stays. In production the page now asks for the version every 5 minutes and when the visitor comes back to the tab, instead of keeping a stream open; a hidden tab asks nothing.
- The server stops at once at a deploy: before, it waited 5 s for the streams of open tabs.
- **For every derived repo:** a tab opened before the update still hears of the first deploy with this version. An nginx rule for `/__livereload` (buffering off) is no longer needed, and does no harm.
- Development hasn't changed: a save shows at once, through the stream.
- Tests: 11 more; each of 13 rules was broken once to see its test fail. A tab left open over a restart with a new build, on the real production build in Chromium, showed the banner; so did a stream opened the old way. Two old tests that described the stream in production now describe development only.
- Review (AD-23, Neon medium): round 1 had 1 finding, fixed (after "Later" the banner came back at a rollback); round 2: nothing found.

---

## 1.0.50 · 2026-12-29 · enhance

**Links and headings look like links and headings**

- The same reset that hid the fields (1.0.49) had made them plain text: "Forgot password?" didn't look like something to tap, and a page's title was as small as its text.
- Headings are larger and bolder by level. A link in a page is underlined and keeps the colour of the text around it, so it can be read on a dark page too. In the navigation only the page one is on has the line.
- The keyboard's place on a link shows the same double ring as on a field.
- **For every derived repo:** it stands in a layer like the rest of the look; a link that is a card or a row takes its line off itself (`form-look.md`).
- Tests: 6 more in each real browser; each of 8 rules was broken once to see its test fail.
- Review (AD-23, Neon medium): round 1: nothing found, 2 of its 3 small remarks handled; round 2 found that one of those fixes could cut a short heading inside a word, fixed; round 3: nothing found.

---

## 1.0.49 · 2026-12-29 · enhance

**Fields and buttons can be seen: every one gets a plain look**

- Tailwind's reset had taken away the browser's own look and nothing gave it back: on every form page the fields were invisible boxes and "Log in" looked like a line of text. Now a field has an edge, the button that sends the form is filled, the others have an edge, and each is high enough for a finger.
- **For every derived repo:** the look stands in a layer in `global.css`, so a page's own CSS and any utility still win. A button that sets only part of its look gets the rest from there: look at each page once when porting (`form-look.md`).
- The keyboard's place shows as a dark ring with a white one next to it, on light and dark pages. The ring on the password's eye was too pale and changed with it.
- A field with an error gets a red edge; what is off looks off.
- **Fixed:** the text "A new version is available." was dark green on a nearly black bar and could hardly be read.
- The parts of a form stand apart, and on a small phone the fields no longer touch the edge of the screen.
- Tests: 15 more in each real browser, which measure edge, text, height and focus on every form page; WebKit showed that Safari draws only the dark ring around a tick box (written down). Each of 19 rules was broken once to see its test fail. One old test found the banner's text by its tag and now by its place. A test about the server log no longer fails when a busy computer makes Redux Toolkit print a warning.
- Review (AD-23, Neon medium): round 1: nothing found; its 3 small remarks were handled, among them the pale button on the page for a server error; round 2: nothing found.

---

## 1.0.48 · 2026-12-29 · enhance

**A page can be read at once: a thin line at the top instead of a loader over the whole page**

- **AD-11, for every derived repo:** the server sends a finished page, but a loader covered it until React was ready. On a 4G phone the login page was hidden for 0.7 s of its first second; now it shows after 0.3 s instead of 1.0 s.
- What a visitor types, ticks or taps before React is ready still counts: signing in during that time works, in Chromium and WebKit. Someone who taps "Log in" and then goes back to correct a field has to tap again: the half-corrected form is not sent.
- **The caret stays where it is** when the page gets ready while someone is typing. It used to jump to the end of the field, which the old loader mostly hid.
- The line shows only when loading takes longer than 0.15 s, stands still for people who ask for less motion, and goes away by itself after 10 s.
- The overlay during a request (signing in, saving) hasn't changed.
- Tests: 6 more, and 3 in each real browser with the scripts held back; each of 13 rules was broken once to see its test fail. The real browser showed the caret bug that jsdom had missed.
- Review (AD-23, Neon medium): round 1 had 1 finding, fixed (a tap in the instant after React was ready sent empty fields), and so were its 2 small remarks; round 2: nothing found.

---

## 1.0.47 · 2026-12-29 · enhance

**`npm run dev` rebuilds a saved file in about a second instead of 11 to 20**

- webpack stays on and rebuilds only what the save touched, for the browser and the server; before, every save ran two full builds. The change is in the open tab after three to four seconds, the server's restart and the refresh included. How the production build is made hasn't changed.
- The server starts again only when something came out different. With an error in the code, the last version that worked keeps running and the terminal says what is wrong.
- After a change to a webpack, Babel or PostCSS config, to `package.json` or to an installed package, start `npm run dev` again.
- A mistake our own build plugins find (a folder in `public/`, a page with a stylesheet of its own) is shown like any other error in the code. `npm run build` still fails on it.
- **Also in production:** a page now carries the build it comes from, so a tab notices a new version that was deployed while the page was loading. Before, it could miss that and never show the "new version" notice.
- `nodemon` is gone, and with it the one advisory we had accepted for a development tool.
- Tests: 22 more, with the real webpack; each of 25 rules was broken once to see its test fail. Every stylesheet was compared between the watched and the full build, and the loop was tried in a real browser.
- Review (AD-23, Neon medium): round 1 had 2 findings, both fixed (an error from a build plugin ended the watching; a page's files were cleaned away while the server's code had an error); rounds 2 and 3: nothing found.

---

## 1.0.46 · 2026-12-29 · fix

**A visitor who leaves is no longer pulled back by the automatic reload** (AD-10)

- A visitor who clicked a link and right after that went somewhere else (another address, another site) could end up on the first link after all, in Safari's engine. The browser drops the page's file when they leave; React then asked for it once more, and that second failure looked like a file that is gone after a deploy, which loads the site again. Leaving now counts for 10 seconds, or until the page is shown again.
- Measured in WebKit: 9 of 120 visitors pulled back before, 0 of 120 now.
- Tests: four more; each part of the rule was broken once to see its test fail. A WebKit test that failed now and then showed it.
- Review round 1 (AD-23, Neon medium): 1 finding, fixed (two files on their way at once); round 2: nothing found.

---

## 1.0.45 · 2026-12-29 · enhance

**One visitor can't fill the error log, and the Docker image stands on one exact Node** (AD-36, AD-40, AD-43)

- Reports from browsers (`/client-errors`, `/csp-report`) had one limit for everyone, 60 lines a minute, so a single visitor could use it up and hide the errors of all others. One visitor now gets 20 of them. Their address is only compared in memory for that minute, never logged. This needs nginx to pass on `X-Forwarded-For`; without it the limit for all counts, as before.
- The `Dockerfile` names one exact Node image, so a server builds on what CI has tested.
- New `npm run audit:node`, in CI on every push and weekly: it fails when a newer Node release fixes a security hole. Without it a pinned image would get old unnoticed.
- `docker ps` shows whether the app is healthy (`HEALTHCHECK` on `/healthz`).
- Tests: 16 more, two of them missing in 1.0.44; each of 12 rules was broken once to see its test fail. The two flood tests expect the new wording of the log line.
- Review round 1 (AD-23, Neon medium): nothing found.

---

## 1.0.44 · 2026-12-29 · feature

**A page about one record has it in its first HTML**

- A page's `fetchData` now gets the id and the query from the address, the signed-in user, and a way to ask the backend as this visitor. Before, it got only the store, so a page such as `/notes/7` could not load its note on the server.
- The browser no longer asks again for what the server has loaded (`usePageData`).
- The page waits 3 seconds at most. When the backend is slow or fails, the page is shown without the data and the browser loads it, instead of the error page as before (AD-28 amended); the log says so.
- A record that doesn't exist is a real 404 with "Page not found", also when it is opened from a link inside the app.
- An id from the address can't lead the server to another endpoint: it reads only what the browser may read too (AD-17).
- A mistake in one page (a promise nobody waits for) is logged and no longer ends the server for everyone.
- `fetchData(store)` became `fetchData({ store, ... })`, and the demo fields `items`, `about` and `error` left the store: an app that ports this version changes its own pages, typecheck names them.
- Tests: 1475 in all, 53 more than before; each of 39 rules was broken once to see its test fail. Existing tests that changed: a page whose `fetchData` throws was the 500 page and is now the page without its data; the tests of the About page and of the store follow the new place of the data.
- Review round 1 (AD-23, Neon high): four findings, all right and fixed: "Page not found" of one query covered its neighbours on the same path, leftover data could reach another page, an address starting with `//` gave the 500 page, and a call next to a failed one stayed open. Round 2: nothing found.

---

## 1.0.43 · 2026-12-29 · enhance

- **Every page has its own name in the browser's tab,** in the history and in bookmarks: "Login · SSR Boilerplate". Before, all were called "SSR Boilerplate".
- **Going to another page inside the app now feels like loading one,** also for people who use a screen reader or the keyboard: the new page starts at the top, and the reading position moves to its heading. Before, a screen reader said nothing, and a long page could open half-way down. Back still returns to the place where you were.
- **The Tab key first offers "Skip to content",** past the navigation. It shows only then.
- The navigation tells which page is the current one.
- Nothing looks different: all 20 page views are the same as before.
- Tests: 23 new ones, two of them in real browsers; each of 13 rules was broken once to see its test fail. Existing tests that changed: the title of a page that doesn't exist ("Page not found" now, "404 Not Found" before), a link in the navigation that has one more attribute, and three that were fragile: one didn't wait for the page change, one failed on Linux only (1.0.41, about an upload that is refused; the app was right), and the browser test of a broken bundle now breaks it with a small server of its own.
- Review round 1 (AD-23, Neon medium): one finding, right and fixed: after "Skip to content", or on a page that needs a login, the reading position stayed where it was. Round 2: nothing found.

## 1.0.42 · 2026-12-29 · enhance · AD-18

- **A text colour or weight set with a Tailwind class now works on every element.** The app's own style for plain text and buttons beat them without a warning, so `text-white` on a button stayed dark. Nothing looks different today: all 20 page views were compared with the version before.
- **The Docker image holds only what the app runs on.** The tools that build it came along too, webpack and TypeScript among them: 112 packages instead of 216, 38 MB instead of 120 MB. Smaller, and fewer packages whose security problems count.
- A leftover script (`devx`) is gone.
- Tests: 11 new ones; each of 4 rules was broken once to see its test fail, and the image check refuses an image with the build tools in it. One existing test changed: the one for fonts also accepts a stylesheet of our own, still nothing from another site.
- Review round 1 (AD-23, Neon medium): nothing found; three small notes done.

## 1.0.41 · 2026-12-29 · enhance · AD-43

- **A backend that hangs no longer leaves a page waiting for good.** After 30 seconds of silence the visitor gets a clear message, and the same at once when the backend is down. Before, a hanging call was never answered (tried: 20 seconds without an answer), and a backend that was down gave a plain text the app couldn't read.
- **The server's log now says so.** A backend that is down, silent or failing left no line at all, also when a page's session check failed and the page only looked fine.
- **One line per page and API call in production,** with the status and how long it took, in the backend's shape: a slow or failing request can be found in both logs by its id. No query, nothing about who the visitor is.
- **A visitor who leaves ends the call at the backend too,** and an answer that breaks off half-way ends in the browser as well, instead of loading forever. Both were found by the new tests.
- An app with an upload or a report that takes longer than 40 seconds gives that call its own time limit.
- **A file or form the backend refuses as too big** now gives the visitor the backend's own message. The browser could be cut off or left hanging in the middle of sending it.
- Tests: 36 new ones; each of 32 rules was broken once to see its test fail. No existing test had to change.
- Review round 1 (AD-23, Neon high): three findings, right and fixed, all in rare moments: a call that announces its upload first had no time limit, a visitor who had already left still started a call, and the refused upload above. Round 2: one right and fixed (a broken-off answer could get our own message mixed in), one declined with a test that proves it doesn't happen. Round 3: one, about a second failure of the same call, fixed. Round 4: nothing found.

## 1.0.40 · 2026-12-29 · enhance · AD-04

- **A repo that deploys has two branches to protect, `development` and `production`.** The rule named only `master`, the one branch here. Now a red CI blocks the merge into both, and there too every commit keeps its CI result: before, a second push soon after the first would have cancelled the first one's run.
- Nothing changes in the app itself.
- Tests: the one about cancelled runs now names all three branches; it was broken twice to see it fail.
- Review round 1 (AD-23, Neon medium): nothing found.

## 1.0.39 · 2026-12-29 · enhance · AD-04

- **CI now builds the Docker image and runs it** with the real `build.sh` and `deploy.sh`, on the mock backend: the page with its files, the user it runs as, the port, a clean stop. A broken `Dockerfile` used to show only on the server.
- **CI looks for passwords, keys and tokens in every commit.** The whole history was searched: three hits, all made-up test data, listed with what they are.
- **A CI run can only read the code,** and the actions it uses are pinned to one exact commit, so a hijacked action can't change this repo. Jobs have a time limit, and a newer push cancels the older run.
- **CI is mandatory for every repo** made from this one, and a red job blocks the merge. The blocking itself is a setting of the Git server, described in `ci.md`. Every check is a script, so another CI server can run the same.
- Nothing changes in the app itself.
- Tests: 17 for the workflow files, and each of 11 rules was broken once to see its test fail. The image check was tried on a `Dockerfile` that runs as root, one that leaves source code in the image, one whose files the app can change, and a port open to other machines: it refuses all four.
- Review round 1 (AD-23, Neon medium): three findings, right and fixed: the check for changeable files looked at two folders as one, a container name left in the shell could have replaced a real container, and a waiting run on `master` could be dropped. Three backlog lines done. Round 2 (only the fixes): nothing found.

## 1.0.38 · 2026-12-29 · enhance · AD-38

- **New major versions of ten packages:** Babel 8, webpack-cli 8, Vitest 5, MSW 3, jsdom 31, jest-dom 8, dotenv 18, path-to-regexp 9, postcss-custom-media 12, postcss-import 17. Nothing changes for users.
- **The oldest browsers are now written down** (iOS 14.5, Chrome 85). Babel 8 would otherwise follow whatever is common today, and an update could lock an older phone out without anyone noticing. Our own script is also less than half as big as before (87 KB became 32 KB, or 16 to 10 KB as it is sent), since those browsers need no rewriting to older code.
- **The guard that keeps tests off the real network** has a test of its own: its setting was renamed in MSW 3, and with the old name it did nothing.
- **Left out: http-proxy-middleware 4.** Two security tests failed with it: a call that isn't on the list of allowed ones reached the backend, and the visitor's address was no longer passed on completely. Version 3 stays; it has no known security problem.
- Tests: 7 new; no existing test had to change. Both new rules were broken once to see their test fail.
- Review round 1 (AD-23, Neon medium, together with 1.0.36 and 1.0.37): nothing found here.

## 1.0.37 · 2026-12-29 · enhance

- **A README:** what this is, how to run it without a backend, the commands, where things are, how to start an app from it. Its steps were followed from a fresh clone, install included.

## 1.0.36 · 2026-12-29 · feature · AD-41

- **The browser tab has an icon**, and so has the app on a phone's home screen. They are neutral placeholders: each app puts its own in `public/`.
- **The app can be installed** (web app manifest): it then opens in its own window. That is also the first condition for push notifications on an iPhone, which still need a check on a real one.
- Before, every first visit asked for `/favicon.ico` and the server rendered a whole "not found" page for it.
- Tests: the files, their real sizes, how they are served, and in Chromium and WebKit that the browser gets every one of them. Each of 9 rules was broken once to see its test fail.
- Review round 1 (AD-23, Neon medium, together with 1.0.37 and 1.0.38): no a/b/c. Three backlog lines, done: a hidden file in `public/` is never published, a folder there fails the build by its name, and an `index.html` there can't replace the home page. Round 2 (only those): nothing found.

## 1.0.35 · 2026-12-29 · feature · AD-33

- **Two shared hooks for data loaded in the browser.** `useApi` keeps the old data on screen while it loads again, drops an answer that arrives too late, and never shows one record under the name of another. `usePolling` asks again at an interval, but not while the tab is hidden, and never on top of a request that is still running.
- Nothing in the boilerplate uses them yet; its pages work as before.
- Tests: 25, and each of 16 rules was broken once to see its test fail.
- Review round 1 (AD-23, Neon medium, together with 1.0.34): two findings here, right and fixed: after a logout the next user could briefly see what the one before had loaded, and polling could stop for good when the computer's clock was set back. Round 2 (only the fixes): nothing found.

## 1.0.34 · 2026-12-29 · feature · AD-34

- **A shared dialog, confirm dialog and menu**, in a plain style each app can change. They all close by one rule: Esc closes the top one and puts the focus back where it was, a tap outside only closes and never presses what is underneath, and going to another page closes them.
- While a dialog is open the page behind doesn't scroll; while a menu is open it still does.
- A confirm dialog starts on Cancel, and while the action runs nothing closes it or starts it twice.
- The boilerplate itself has no dialog or menu yet, so its pages look the same as before.
- Tests: 28 for the rules and 7 in Chromium and WebKit at phone width, accessibility scan included. Each of 29 rules was broken once to see its test fail. Not yet seen on a real iPhone.
- Review round 1 (AD-23, Neon medium, together with 1.0.35): one finding here, fixed: on an iPhone a tap on plain text sends no click, so the menu would have stayed open. Four backlog lines fixed too, one declined. Round 2 (only the fixes): no a/b/c; one line to the backlog, one declined.

## 1.0.33 · 2026-12-29 · enhance · AD-10

- **Every page is a file of its own.** A visit loads only the code of the page asked for, so a repo with heavy pages no longer makes every visitor download all of them. Here, with small pages, the first visit gains little (117 KB becomes 114 KB on Home).
- **After a deploy a returning visitor loads about 16 KB instead of 117 KB:** the packages are a separate file, which stays in the browser's cache when only our own code changed.
- **No waiting between pages:** the pointer or the focus on a link already loads its page, and the old page stays usable until the new one is there.
- **A tab left open during a deploy** asks for files that are gone. Going to such a page now loads the site once in its new version.
- **A missing file reloads the page at most once**, however many are missing, and no longer when the visitor is already on the way to another page: that reload cancelled where they were going.
- Buttons still work from the first moment: the page's own code is there before React starts.
- **For developers:** a new page gets a `lazyPage` line in `src/routes.ts`, and a test that renders `App` loads the pages first (`loadAllPages`).
- Tests: loading once, ahead, and after a deploy, offline and without storage; the build's file list; 8 more in each of the two real browsers. 24 existing tests now load the pages first, and four assert the new script tags; what they check is unchanged. Every page looks the same as before, compared by screenshot at two widths.
- Review (AD-23, Neon high), all findings right and fixed. Round 1, three: a page that failed was never tried again, up to four reloads in a row, a reload though the visitor had gone elsewhere. Our own WebKit run found one more of that kind: a reload while leaving. Round 2 (only the fixes), two: the back button to a failed page, a double click. Round 3 (only those), one: an error flashed when a link was clicked again while the reload was under way. Round 4 (only that): no a/b/c; of two backlog lines, one added to the tests, one declined (a clock set back within those seconds).

## 1.0.32 · 2026-12-29 · enhance · AD-37

- **React Router v7** instead of v6. Nothing changes for users, and pages and routes are written as before; only the import is now `react-router`. No framework mode.
- **The four accepted security advisories are gone:** they existed only in v6. The list of exceptions is empty, and a test fails the audit if anyone goes back.
- **Our own guards stay:** the check on where a sign-in may lead (the server's redirects never pass the router) and the limit on a page's path length. A path of 15,000 slashes, slow in v6, takes v7 7 ms.
- The script grew by 6 KB compressed.
- **Fix, older than this version: a page address with several slashes at the end** (`/account/password//`). The server didn't recognise it, while the browser did: a guest got an empty page instead of the login page, and a page with a one-time link lost its "never store". Server and browser now use the same matching.
- Tests: every existing test passes as it was, except the one about the exceptions list, which now asserts the opposite. New: the server's rules for a page hold for every spelling of its address; Logout on a protected page doesn't lead back to it. The browser tests pass in Chromium and WebKit.
- Review round 1 (AD-23, Neon high): two findings. The slashes above: right, fixed. A Logout that would lead back to the protected page: didn't happen in any of our tries (jsdom, Chromium, WebKit), declined, tests added. Round 2 (Neon high, only the fix): no a/b/c; one of two backlog lines added to the tests.

## 1.0.31 · 2026-12-29 · enhance · AD-43

- **Twelve packages moved to their newest version within the same major**, among them TypeScript 7.1, webpack 5.114, Redux Toolkit 2.17, axios 1.23 and Biome 2.6.12. Nothing changes for users. The new majors come one by one in later versions.
- **Browser error reports:** a very long text is cut after the private parts are taken out, not before, so no half of a token can stay behind; a report without a page no longer logs the word "undefined".
- Tests: three new ones for those two. No existing test had to change. The accessibility scans in real browsers no longer open an extra tab each, which made one of them run into its time limit on a busy computer; they still find a pale text, a nameless button and a missing page language.
- Review round 1 (AD-23, Neon medium): nothing found. After it only the browser test changed.

## 1.0.30 · 2026-12-29 · feature · AD-43

- **An error in a visitor's browser now shows up in the server's log:** what broke, on which page, in which version and browser. Before, nobody knew unless a user said so. It also hears a script that breaks before the page starts working.
- **Nothing about who the visitor is**, and no outside service: it goes to this app's own server, which also removes email addresses, URL queries and long tokens from the texts.
- **It can't flood the log:** 10 reports per page load, 60 lines a minute, nothing from browser extensions.
- **One id per request** (`X-Request-ID`), on every answer, in our log lines and at the backend, so one search finds a request in both logs.
- **Changed for whoever reads the logs:** in production each line is one JSON object, in the backend's shape. `grep '\[ssr\]'` and the like still work.
- Tests: 44 new ones, seen to fail with 32 deliberate breaks, and two in real browsers that read the server's log. No existing test had to change. One browser test did five accessibility scans and came close to its time limit; it is two tests now.
- Review round 1 (AD-23, Neon high): one finding, right and fixed: a URL query with a bracket or a quote in it was only partly removed from the log. Four of its six backlog lines fixed too. Round 2 (Neon high, only those fixes): no a/b/c; one of its three backlog lines added to the tests, the other two go into the next version.

## 1.0.29 · 2026-12-28 · enhance · AD-10

- **The first visit downloads much less:** the script goes from 467 KB to 110 KB, the stylesheet from 25 KB to 4.5 KB. Until now the app sent both uncompressed, unless the server in front of it did it.
- **Compressed once, at build time** (Brotli and gzip), so it costs nothing per request. Each browser gets what it accepts, anything else the plain file.
- **Pages are not compressed, on purpose:** they mix the visitor's own data with text from the URL, and the size of a compressed answer can give that data away (BREACH).
- No new dependency and no server setting.
- Tests: which copy goes to which browser, headers and cache, a build without copies, a page and the service worker staying plain; seen to fail with nine deliberate breaks. In Chromium and WebKit the files arrive compressed.
- Review round 1 (AD-23, Neon high): no a/b/c. Of its five backlog lines, three added to the tests; two declined (a guard for a file type the build never compresses, a header on a request that is refused anyway). No production code changed after it.

## 1.0.28 · 2026-12-28 · feature · AD-42

- **Tests in real browsers:** `npm run test:e2e` builds for production and runs the main flows in Chromium (Chrome, Edge) and WebKit (Safari): pages and hydration, the two-step sign-in, reload, logout, an expired token, a guest sent to login and back, the password field, phone width, the code font. Its own CI job.
- **Every such test also fails** on a script or console error, a hydration mismatch, something the page policy blocks, or a request to another site.
- **Accessibility is checked by machine** (axe, WCAG 2.1 A and AA) on every page. The first run found real problems, now fixed: pages didn't name their language (`<html lang="en">`; an app in another language changes it), hint texts and error messages were too pale, and the Home title was dark on dark on a wide screen. **Visible change:** those texts are darker.
- Not covered: Safari on a real phone, the on-screen keyboard, web push, the real backend.
- Tests: 64 (32 per browser), seen to fail on deliberate breaks, among them the old classic JSX runtime that left every page dead ("React is not defined"). One new fast test: every page names its language.
- Review round 1 (AD-23, Neon medium): three findings, all right and all in the tests, which measured or checked before the page was ready; fixed, with its four backlog lines. Round 2 (Neon medium, only those fixes): no a/b/c.
- After round 2 one more test fix, found by a deliberate break and missed by both rounds: the phone-width tests could never fail, because the page hides what is too wide instead of scrolling. They now measure what is cut off. No production code changed after round 1.

## 1.0.27 · 2026-12-28 · enhance · AD-35

- **Codes are shown in JetBrains Mono** (owner's decision), so they look the same on Windows, Mac and phones; until now each device used its own monospace font. Today that is the sign-in code field. Other text stays in the system font.
- **Every character of a code shows as typed:** this font joins `->` or `--` into one sign by default; that is switched off for codes.
- **The font is our own file** (40 KB), not from Google Fonts: no request to another site, no change to the page policy. A browser downloads it only on a page that shows a code, then keeps it for a year.
- For derived repos this stays the **default, not a must**: a repo may choose its own fonts.
- Tests: two existing ones changed because what they guard did: "keeps Tailwind's default monospace stack" now expects JetBrains Mono first, and "downloads no font" now expects only our own files. New: the files match their recorded SHA-256, a code never downloads the file for other letters, no joined signs, hashed names under `/_app/`. Seen to fail with eight deliberate breaks. Checked in Edge on the production build: the code field really uses the font, home and the password step download none, no CSP report.
- Docs: web push (AD-41) was never tried on Android, in Safari or with a click on a real notification. That is now a written condition before an app releases push to its users, and a point to discuss when a new repo is created.
- Review round 1 (AD-23, Neon medium): no a/b/c. Its two backlog lines fixed, both in tests (a font file never ends up in the manifest, the range check also reads lowercase). No production code changed after it.

## 1.0.26 · 2026-12-28 · fix

- **The "You can try again in N s." wait can't get stuck any more** (sign up, verify email, forgot / reset / change password). If the page hung right after a "too many attempts" answer for longer than the wait itself, the countdown never started and the button stayed off until a reload.
- Tests: the countdown has its own (each second, three lengths of hanging, a second wait), two seen to fail on the old code. The five page tests of the wait now give the button a moment to come back instead of expecting it at once: one of them failed a single time in a full run on a busy machine. That failure couldn't be repeated, so the cause is likely but not proven. Checked in Edge with a page that really hangs for 5 s: the button comes back now, and stayed off with the old code.
- Review round 1 (AD-23, Neon high): no a/b/c. Of its three backlog lines, two fixed (the test of a short hang also checks that the wait isn't cut short, one docs line), one declined (a test that counts renders: nothing a user sees). No production code changed after it.

## 1.0.25 · 2026-12-28 · feature · AD-41

- **Push notifications:** a signed-in user can get notifications on a device while the app is closed. A card at the bottom right asks once (*Enable* / *Not now*, until tomorrow / *Don't ask again*), and the devices page has a switch to turn them on or off. The browser's own permission question comes only after a click.
- **They stop when the user signs out here,** also when the session ends or the logout call fails, so the next person on a shared computer never sees them. Each user's choice is kept per browser.
- **Shows nothing until the backend offers web push** (three endpoints, contract in `web-push.md`); the Go backend boilerplate doesn't yet. The mock answers all three but never sends a push. A backend without them gets one 404 per page load of a signed-in user.
- New: the service worker `/sw.js` (shows a push, opens its page on a click, caches nothing), three entries in the `/api` allowlist, `worker-src 'self'` in the page CSP.
- **Not yet on iPhone / iPad:** they need an installed app (manifest and icons), a separate piece.
- Tests: each agreed rule has one, seen to fail with 23 deliberate breaks. Three existing tests changed because what they list did: the exact page policy, the allowed and the refused `/api` calls. Checked in Edge and Chrome on Windows with the policy enforced and real pushes through each browser's own push service, up to a push after sign-out that never shows. A click on a real notification and Android aren't checked yet.
- Review round 1 (AD-23, Neon high): five findings, all right and fixed. The first user's push survived someone else signing in without a sign-out while the backend failed; a subscription that took long was saved for whoever was signed in by then; the switch ignored a change in another tab; an unanswered permission question locked the next user's card; the "is on" message came back at a later sign-in. Its three backlog lines are fixed too (a test for the 15 s limit, the devices page address with a slash at the end, the mock forgetting subscriptions when this device is signed out from the list).
- Review round 2 (AD-23, Neon high, only those fixes): no a/b/c. Of its three backlog lines, two fixed (tests for the same user signing out and in again meanwhile, one docs line); one parked: a sign-out during a page load's own check can cost one needless request, nothing is saved or shown. No production code changed after it.

## 1.0.24 · 2026-12-27 · enhance · AD-40

- **The script policy (CSP) of every page is now enforced:** the browser refuses scripts and styles the server didn't write, inline handlers and calls to unknown sites, and still reports each one as a `[csp] violation …` log line. Before, it only reported.
- **New `.env` key `CSP_REPORT_ONLY=true`** goes back to reporting only, with a warning at start-up. **Porting this to an app that already runs:** set it on the dev server first, fix what the `[csp]` lines name, and remove it after one release without any, before production. Only the exact `true` counts; anything else enforces.
- Pages now send one `Content-Security-Policy` header with the whole policy, the framing ban included; every other answer keeps the short `frame-ancestors 'none'`.
- Tests: 19 existing ones changed because the header they read did: pages (404 and 500 too) are checked for the enforced policy, and the AD-27 tests look for the framing ban inside it. "Blocks nothing yet" is replaced by tests of the new key (pages, 404, 500, other answers, start-up, values that are not `true`), seen to fail with five deliberate breaks. Checked in Edge on the app's own headers, production and development builds, with and without the key.
- Review round 1 (AD-23, Neon high): no a/b/c. Its three backlog lines were gaps in the tests, all fixed (redirects and the over-long path in both modes, the exact policy of a 302, the text of the warning); no production code changed after it.

## 1.0.23 · 2026-12-27 · enhance · AD-16, AD-23

Three things a derived repo built first and offered back:

- **`JsonApiError.pointerErrors()`:** a form with repeated rows gets each message under its own row and field (`rows/2/due_date`). `fieldErrors()` gives one message for the whole list, so the others got lost. Nothing in the boilerplate uses it yet; `fieldErrors()` is unchanged.
- **AD-23: no production code merges unreviewed.** Code changed after the last review round, a fixed backlog line too, gets one more small round over only that change; tests and docs don't.
- **Tests may take 15 s each** instead of 5: long page flows timed out in the full run on a busy machine.
- Tests: the new keys, escaped names, first message per field, names like `__proto__`, `fieldErrors()` as before. Review round 1 (AD-23, Neon high): no a/b/c. Of its five backlog lines, three fixed (two missing test cases, one docs line), two declined (a pointer the backend never sends, an empty forged CSP report); no production code changed after it.

## 1.0.22 · 2026-12-27 · enhance · AD-40

- **Every page now tells the browser which code belongs to it (script CSP), in Report-Only mode:** nothing is blocked yet. Each response has its own random nonce on the scripts and styles the server writes; any other script or style in the HTML, an inline handler, or a call to an unknown site is reported. Enforcing it is a separate later step, after one dev release without reports.
- **New endpoint `POST /csp-report`:** browsers post violations there and the server logs one `[csp] violation …` line each. Queries are cut off (they can carry reset tokens), browser extensions are ignored, bodies over 16 KB are refused, at most 60 lines a minute.
- The reload for a page that names an old bundle moved from an `onerror=` attribute to the inline script, and the new-version banner no longer uses `style="…"` attributes: a nonce covers neither. Both behave as before.
- The About demo page's outside call (jsonplaceholder) is allowed by name, from the page's own URL; a new repo drops both together.
- A page's HTML is now different on every request, so it is always sent in full, never answered with 304.
- Tests: new `src/server/csp.test.ts` checks every route for code the policy would block, and the report endpoint, seen to fail with six deliberate breaks. Existing tests of the bundle tag, the bundle reload and the 500 page changed with the markup; their rules did not. Checked in Edge with production and development builds, also with the policy enforced by a proxy.
- Docs: `auth-pages.md` now says sign up was checked against the real backend after 1.0.21 too.
- Review round 1 (AD-23, Neon high): no a/b/c. Of its three backlog lines, two fixed with tests (a list sent as a report is refused; the reload listener comes before the bundle tag), one declined after a check in Edge (`frame-ancestors` does work in a Report-Only header).

## 1.0.21 · 2026-12-27 · enhance

- **Sign up no longer tells whether an email has an account:** the Go backend boilerplate now answers a new and a taken email the same (its decision 0033: `202` with only a message, no account, no `409`). After a send the page always shows "Check your email" with the typed address and a Sign in link that carries it, instead of "Account created" or "That email is already registered." The email itself says what comes next: a verification link, or that the address already has an account.
- **Port this together with the backend change:** on a `202` the old page fails, since it reads an account from the answer. The new page also works with a backend that still answers `201` / `409`; the 409 text then shows above the button.
- A very long email address wraps on the auth pages instead of running off a phone screen (found in the Edge check of this change).
- The mock (`MOCK_AUTH=true`) answers the same way and prints an "already have an account" notice to the console for a taken email.
- Tests: the sign-up cases that expected the `201` account or the `409` now assert the new contract (page, API client, mock), seen to fail on the old code; new ones check that a taken email gets exactly a new one's answer and leaves the first link working. Rules `auth-pages.md`, `testing.md`. Review round 1 (AD-23, Neon high): no a/b/c, no backlog lines.

## 1.0.20 · 2026-12-27 · enhance · AD-39

- **The server refuses to start in production on a setup that must not run:** without `API_BASE_URL`, or with `MOCK_AUTH=true`. The mock on a real server let anyone sign in with the demo account and only printed a warning; a missing `API_BASE_URL` stopped with an unclear error from the proxy library. It now exits with code 1 and one log line per problem, naming the key, which `deploy.sh` shows.
- **New key `ALLOW_MOCK_AUTH_IN_PRODUCTION`:** a dev server that runs the mock on purpose sets it to `true` next to `MOCK_AUTH=true`; the warning stays. **Before updating such a server, add it to its `.env`.** A local `npm start` in mock mode needs it too.
- Production means built for production or started with `NODE_ENV=production`: the build writes its own value into the bundle, so checking only that would have let a plain `npm run build` + `npm start` through.
- In development the mock now really runs without `API_BASE_URL`, as `.env.example` said; it used to crash.
- New behaviour tests in `src/server/startupEnv.test.ts` and `src/server/server.test.ts` (the process stops before it listens), seen to fail with each guard broken on purpose; also checked by starting the real development and production bundles. No existing test changed. AD-39 moved to Established; rules `ssr-server.md`, `docker-deploy.md`, `new-repo.md`, `testing.md`. Review round 1 (AD-23, Neon high): no a/b/c; its two backlog lines, both missing tests of the start itself, added (every problem logged, `.env` read first, the mock without `API_BASE_URL`).

## 1.0.19 · 2026-12-27 · fix

Parked review findings and reports from derived repos, those still worth fixing:

- **Page loads no longer stall after a few back-button pages:** the live reload connection stayed open on every page the browser keeps for the back button. Over HTTP/1.1 (local servers, any server without HTTP/2) the 7th page load hung. The page now closes it when left and connects again when it comes back, so a deploy made meanwhile is still noticed. Checked in Edge on the production build: before, the 7th load stalled with 6 open connections; now 9 loads in a row with one.
- **Session refresh works where the browser refuses Web Locks** (a sandboxed iframe): the request failed with the browser's error; it now refreshes without the lock.
- A request whose query only mentions a login path (`?next=/auth/login`) is refreshed like any other; an empty message from the backend for a deactivated account falls back to its title; an untouched select whose first options sit in a disabled group no longer counts as changed by the user before the page was ready.
- The server refuses to start when `client-assets.json` holds anything but plain `.js` / `.css` file names under `/_app/`. The mock answers with the backend's JSON:API media type.
- Tests: new behaviour tests for each of these, seen to fail first, plus two for behaviour that was right but untested (offline during a refresh, `refresh_superseded` followed by another 401). The Web Locks stub in `api.test.ts` now checks `ifAvailable: true`. The stylesheet pipeline test gets 30 s, since it could pass the default 5 s on a busy machine. No existing expectation changed. Rules `client-state-api.md`, `ssr-server.md`.

## 1.0.18 · 2026-12-27 · enhance · AD-38

- **Dependency audit in CI:** nothing told us when a package we ship got a known security hole. `npm run audit:prod` now fails on a high or critical advisory in a production dependency, on every push and pull request and every Monday (`.github/workflows/audit.yml`). It is a small script of our own over `npm audit`, no new dependency.
- **Accepted advisories** are listed in `scripts/audit-exceptions.json`, each with its GHSA id, the reason and a review-by date. Once that date passes the audit fails until someone looks again. Listed now: the four React Router v6 advisories fixed only in v7 (one high, three moderate), checked against the code again, to review by 2027-03-31. Accepting one advisory never accepts the whole package.
- When the audit can't run (npm registry down, unreadable answer, a mistake in the list) it fails, it never passes silently.
- `npm audit fix`: `semver` updated (7.8.6 and 6.3.2), which clears its moderate advisory. Still reported: nodemon's `minimatch`, a moderate in a development tool with no fix but a downgrade.
- New behaviour tests in `src/test/audit.test.ts`, each rule seen to fail with the script broken on purpose. No existing test changed. AD-38 moved to Established; rules `build.md`, `testing.md`, `new-repo.md`. Review round 1 (AD-23, Neon medium): no a/b/c; its backlog line fixed (a report whose list has another shape fails too).

## 1.0.17 · 2026-12-26 · enhance · AD-37

- **Addresses that try to leave the site after login:** React Router v6 passes on a path such as `/\evil.example` or one with a hidden tab, which a browser can read as another site; the fix exists only in v7. We stay on v6, and `safeNext` stops these values before any navigation or redirect. It already refused a plain backslash or tab. It now also checks the path decoded once, so `/%09/evil.example` and an encoded newline, `\`, `/` or dot segment go to the home page too. As written those stay on this site, so this closes a gap for anything that decodes the path on the way, not a known way out.
- A path that can't be decoded now goes home everywhere, not only after login: a visitor whose access token expired on such an address lands on the home page instead of the 404 page. Encoded characters inside a normal address (`/notes/a%5Cb`) are kept.
- An `/api` path is refused in every spelling (`/%61pi/me`, `/api%2Fme`), not only as written. Express answers these with a 404, but something in front that decodes the path could pass them to the backend. Found in review round 1 (AD-23), which had no a / b / c.
- Every navigation, link and redirect in the code was checked: the targets are fixed texts or pass through `safeNext`; the one-time link pages go back to their own path only.
- New behaviour tests over one shared list (`src/test/offSitePaths.ts`): the guard itself, the resume redirect with a live and an ended session, and the login page after signing in. The encoded cases were seen to fail before the change. No existing test changed. AD-37 moved to Established; rules `auth-pages.md`, `build.md`, `testing.md`.

## 1.0.16 · 2026-12-25 · development

- **Code comments name the decision only:** three comments (`version.ts`, the password input and its test) pointed to a rule file. They now say just AD-13 / AD-24, so a repo created from this one doesn't copy a path to a file it keeps out of git. No code or test changed.
- **Review rule (AD-23):** the review effort is set by what the code under review touches, never by the round number: high for risky areas, medium otherwise, also when round 2 checks a fix.

## 1.0.15 · 2026-12-25 · enhance · AD-36

- **Runtime moved from Node 20 to Node 24 LTS:** Node 20 stopped getting security fixes on 2026-04-30, and it is the process that serves every page. The Docker image, CI, `engines` in `package.json` (`>=24`) and `@types/node` now all say 24, which is supported until 2028-04-30. Node 26 is the next step. Nothing changes for users: the client bundle built on 20 and on 24 is the same file.
- The Node 24 types showed that `LiftLoader` used `Array.prototype.at`, which our ES2019 target leaves out for older browsers. Replaced with a plain index; same behaviour. Two test helpers changed the same way (`mock.lastCall`), their assertions did not.
- Checked on Node 24 itself: lint, typecheck, all 839 tests with coverage, the production image (`/healthz`, UID 10001, clean exit on SIGTERM), and login, reload and logout in Edge in mock mode at 390 and 1280 px.
- New behaviour tests in `src/test/nodeVersion.test.ts`: the image is on Node 24 or newer in both stages, and every CI workflow, `engines` and `@types/node` are on the same major. Each was seen to fail with one place left on another version. One more in `LiftLoader.test.tsx`: a select whose server HTML marks two options is left alone.
- The image is larger (Node 24's base image, plus a TypeScript binary npm 11 installs through `postcss-loader`): noted in `build.md`, not changed here. AD-36 moved to Established in the register; rules `build.md`, `docker-deploy.md`, `testing.md`. Review round 1 (AD-23, Neon high): no a/b/c; its two backlog lines fixed (every workflow is checked, the two-options case has a test).

## 1.0.14 · 2026-12-17 · development

- **New rule `new-repo.md`:** the checklist for creating a repo from the boilerplate, written while creating the first server app from 1.0.12: what to ask the owner first, how to copy (tracked files only, fresh history), what to rename, how to drop the About page and move its tests to fixture pages, docs and rules in the new repo, environment, and the checks before the first commit. Indexed in `CLAUDE.md`. No code or test changed.

## 1.0.13 · 2026-12-17 · development

- **FE security decisions AD-36..AD-40 registered (backlog, not built yet):** from a read-only security audit of the boilerplate at 1.0.12. AD-36 runtime on a supported Node LTS (Node 24; Node 20 ended 2026-04-30). AD-37 React Router v6 stays, with behaviour tests that backslash / tab / `%09` tricks in `next` never leave the site. AD-38 dependency audit in CI and weekly, with a reviewed exceptions list. AD-39 production start-up guards (`API_BASE_URL` required, `MOCK_AUTH=true` only with a second explicit flag). AD-40 script CSP with per-response nonces, Report-Only with a `/csp-report` log first, then enforced (static sites: hashes in `_headers`). Build order AD-36 → AD-40; every derived repo follows.
- Already fine, no work: state escaped in the page, no `dangerouslySetInnerHTML`, tokens only in HttpOnly cookies, `safeNext`, no server-side fetch to a user-given URL, no source maps in production, fixed 500 page, AD-27 headers, `no-store` on signed-in pages, non-root container.
- `.gitignore`: `*.local.md` (local plans). No code or test changed.

## 1.0.12 · 2026-12-10 · enhance · AD-14

- **AD-14 CSS for older browsers:** PostCSS now flattens nested rules (`postcss-nesting`) and turns media range queries into `min-width` / `max-width` (`postcss-media-minmax`), after Tailwind and custom media, as static site A does. iOS < 16.5, Chrome < 112 and in-app WebViews drop both. This mattered already: the home page's `@media (--medium)` shipped as `(width > 768px)`, so on those browsers the wide-screen background never applied. It now ships as `(min-width: 769px)`. Checked in Edge: the background switches exactly between 768 and 769 px.
- Newer units (`svh` / `dvh`, `cqi`...) need a plain fallback declaration of the same property first, or `@supports` (custom properties: `@supports` only). The boilerplate uses none today, and a test now checks every stylesheet.
- AD-14 moved to Established in the register. New rule `css-older-browsers.md`; `build.md`, `testing.md`. New behaviour tests in `src/test/postcssPipeline.test.ts` (nesting and ranges flattened, custom media and nested media included; every source stylesheet clean after the pipeline; the fallback check with its own cases). No existing test changed. Review round 1 (AD-23, Neon medium): no a/b/c; its backlog line fixed (the check also catches negative values, upper-case units and `svmin` / `dvmax`).

## 1.0.11 · 2026-12-10 · enhance

- **Dependency update, same major versions only:** `npm audit` went from 25 findings (2 critical, 15 high) to 4. Updated: Express 5.3, axios 1.22, http-proxy-middleware 3.0.11, path-to-regexp 8.4.2, serialize-javascript 7.1.5, React / React DOM 19.3.1, React Router 6.30.6, Redux Toolkit 2.16, Babel 7.29.17, webpack 5.113, Tailwind 4.3.5, Biome 2.6.10 (still pinned exact) and the rest within their ranges; transitive fixes through `npm audit fix` (proxy-addr, body-parser, fast-uri, cross-spawn, ...). No major upgrades yet (Vitest 5, path-to-regexp 9, dotenv 18, `@types/node` 26, React Router 7, webpack-cli 7, postcss-custom-media 12).
- **Page path length guard:** React Router v6 matches a URL with a long run of slashes in quadratic time (GHSA-x8j4-g9rr-8j87), and only v7 fixes it. Measured on the built server: 0.29 s of CPU for a 15,000-slash URL versus 10 ms for a normal page. The page handler now answers `414 URI Too Long` (plain text, `no-store`) to a page path over 2,048 characters, before the session check and any route matching. The query doesn't count, and `/api` paths are not affected.
- Still reported and accepted: nodemon's minimatch (dev only, watches our own files) and three React Router v6 advisories that don't reach this app. Two concern data-router `redirect()` and SSR error hydration (this app uses declarative `BrowserRouter` / `StaticRouter`). The third is the backslash open redirect in `navigate`: the only untrusted path we navigate to is `next`, and `safeNext` normalises it with `URL`, so backslash and tab tricks become `//host` and are refused. All of them go away with React Router v7.
- Rules: `build.md` (dependency policy and the accepted findings), `ssr-server.md` (the guard), `testing.md`. 7 new behaviour tests ("SSR page path length guard" in `app.routes.test.ts`, the 414 in the AD-27 table of `securityHeaders.test.ts`); no existing test changed. Review round 1 (AD-23, Neon high): no a/b/c; its backlog line fixed (the 414 answer carries the security headers).

## 1.0.10 · 2026-12-10 · feature

- **Remember this device:** the login's password step has a "Remember this device" checkbox, unticked by default, with the hint "Stay signed in here until you log out. Don't use on a shared computer." Ticked, the login sends `trust_device: true` and the backend keeps the session going until logout instead of ending it 7 days after sign-in; the device list then shows the device as remembered. The code step is unchanged (it still asks for the code).
- The box is read from the form when submitting, so a tick made before the page finished loading counts too (AD-11); its choice comes back when the password step returns.
- Mock: the choice is kept in the mock's cookies, through refresh and the server-side resume, and shown in the device list.
- Rules: `auth-pages.md` ("Remember this device"), `login-otp.md`. New behaviour tests (login page, pre-React tick, SSR, API client, mock, resume); no existing test changed. Review round 1 (AD-23): no a/b/c; its backlog line fixed (the resume test checks an untrusted session stays untrusted too).

## 1.0.9 · 2026-12-10 · enhance

- **AD-35 fonts, as server app M (owner's decision; Optional: the boilerplate's default, derived repos may choose their own):** the page uses system fonts, `--font-sans: "Segoe UI", Arial, Helvetica, sans-serif`, and downloads nothing: the Google Fonts Roboto Mono `<link>` is gone (no third-party request, no font swap). Body weight 400 (was 600 for Roboto Mono). The sign-in code field uses Tailwind's default `--font-mono` (`font-mono`), and the 500 page the same sans stack.
- Rule `fonts.md` updated (AD-35 is the default only; a derived repo may change its fonts). New behaviour tests: `src/test/fonts.test.ts`, "SSR: fonts" in `app.test.ts`, the code field in `LoginPage.test.tsx`. No existing test changed.

## 1.0.8 · 2026-12-10 · feature

- **AD-29 runtime config:** values that differ per environment and are needed in the browser now come from the server's environment when the page is served, not from the build, so one Docker image runs in dev and prod. The server sends an explicit list of keys to the page (`window.__APP_CONFIG__`, its own script) and renders with the same values, so the first HTML and the browser always agree. Nothing secret goes there: it is public. Pages read it with `useRuntimeConfig()`.
- First key: `mockAuth`. The login page shows "Demo credentials: demo@example.com / password123, sign-in code 123456" **only with `MOCK_AUTH=true`**; against a real backend it no longer shows them.
- Rules: `ssr-server.md` ("Runtime config (AD-29)"), `architecture-decisions.md` (AD-29 moved to Established), `testing.md`, `auth-pages.md`; `.env.example`.
- New rule `fonts.md` (a note, no code change): fonts as server app M does them. UI text in a system font stack (`--font-sans`), monospace in Tailwind's default `--font-mono` (`ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace`), nothing from a font CDN; a font that must match something exactly is self-hosted (woff2 + licence + SHA-256 test, hashed file names). 11 new behaviour tests (runtime config, SSR, hydration, login); 1 existing test (the login page's demo hint) now renders in mock mode, as decided. Review round 1 (AD-23): no a/b/c; its two backlog lines fixed (test cleanup in `afterEach`, a truthy non-boolean `mockAuth` is not mock mode). The login overlay test no longer races a fixed 50 ms delay (it failed once under load; same assertions).

## 1.0.7 · 2026-12-10 · enhance

- **Back to the page after signing in:** a visitor sent to the login page because they weren't signed in (opening a signed-in-only page, a session that ended while on one, or an ended session found while refreshing on page load) now goes back to that page once signed in, its query included, instead of the home page. The page travels as `?next=` on the login URL.
- Only pages on this site are followed: another site, `//host`, an `/api` path, an `/auth` page (login, register...) or a password-reset / email-verification link (its one-time token must never sit in the login page's address) sends the visitor home instead. The top bar's Logout still goes to a plain login page.
- Rules: `auth-pages.md`, `ssr-server.md`, `testing.md` (the test helper also reports the query now). 40 new behaviour tests; 7 existing tests now expect the login redirect to carry `?next=` (the server's protected-page redirect, the resume route's session-end redirects), as decided; nothing else in them changed.

## 1.0.6 · 2026-12-10 · feature

- **Signed-in devices** (`/account/devices`, linked from the top bar as "Devices" while signed in; guests are sent to the login page): every browser or app where the account is signed in, this one first and labelled "This device". Each row has a short name read from the browser's user agent ("Edge on Windows", "Safari on iPhone"; the full string on hover), its IP, when it was last used and signed in, and whether it stays signed in (remembered) or when it signs out by itself. The dates are in the visitor's own time zone, so the list loads in the browser after the page, which first says "Loading your devices…".
- **Sign out** another device at once, with no confirm: its row goes and the page says so; a device that was already signed out meanwhile goes too, with "was already signed out". This device has no Sign out button (the top bar's Logout does that). One sign-out at a time; a failed one keeps the row and shows the error. A failed load offers Try again; an expired sign-in is refreshed and the call sent again.
- **Mock (`MOCK_AUTH=true`):** lists this browser plus two demo devices (a remembered iPhone, a Firefox on Linux); signing one out removes it until the server restarts, and a password change or reset removes both.
- Rules: `auth-pages.md`, `ssr-server.md`, `client-state-api.md`, `testing.md`. 65 new behaviour tests (page, device names, nav, client routing, service, mock, SSR, allowlist); no existing test changed.

## 1.0.5 · 2026-12-09 · feature

- **Change password** (`/account/password`, linked from the top bar as "Change password" while signed in): the current password and a new one, both with the show / hide button. The first page only signed-in users can open: a visitor who isn't is sent to the login page.
- After the change this device **stays signed in** and every other device is signed out (the backend does that); the page clears both fields and says so. A wrong current password is shown under its field; after 5 wrong ones the button waits for the `Retry-After` seconds. A new password that is too short or too long is said before anything is sent ("New password must be…", the backend's wording). An expired sign-in is refreshed and the change sent again, so it doesn't fail after 15 minutes on the page.
- **Mock (`MOCK_AUTH=true`):** checks the current password (the demo one, or the last one set) and keeps the new one until the server restarts; 5 wrong ones in 15 minutes give a 429.
- Rules: `auth-pages.md`, `ssr-server.md`, `client-state-api.md`, `testing.md`. 29 new behaviour tests (page, nav, client routing, service, mock, SSR, allowlist) plus 1 more from the allowlist's per-entry forward test; no existing test changed.

## 1.0.4 · 2026-12-09 · feature

- **Create an account** (`/auth/register`, linked from the login page as "Create an account"): name, email and a password with the show / hide button. A password that is too short or too long is said before anything is sent; an email that already has an account (any case), an address under `.test` and the backend's other checks are shown under their own field.
- **Account created:** registering does not sign in. The page says where the verification link went and that signing in now works too, because the sign-in code the backend emails also verifies the address. Its Sign in link opens the login page with the email already filled in.
- **Verify your email** (`/verify-email`, the path the backend's email links to): the page verifies by itself once it has loaded (never while the server renders it), says "Your email is verified." and offers Sign in, or Continue when already signed in. The token from the link is handled like the reset link's: kept in memory, out of the address bar at once, page never cached. A used or expired link says so and suggests signing in instead (or, when already signed in, says the email is already verified); a network error or a 429 offers Try again.
- No "send me a new verification link" button: the backend only allows it for signed-in users, and they are always verified already.
- **Mock (`MOCK_AUTH=true`):** register checks like the backend and prints the verification link in the server console. Accounts made there can verify but not sign in (the mock knows only the demo account).
- The reset page now shares the one-time link handling with the verify page (`useOneTimeToken`); no change in behaviour.
- Rules: `auth-pages.md`, `ssr-server.md`, `client-state-api.md`, `testing.md`. 48 new behaviour tests (pages, service, mock, SSR, allowlist) plus 2 more from the allowlist's per-entry forward test; one existing test changed only by name: the reset page's dead-link text is now the shared `INVALID_LINK` (same text).

## 1.0.3 · 2026-12-09 · feature

- **Forgot password** (`/auth/forgot-password`, linked from the login page as "Forgot password?"): enter an email and the backend emails a reset link. The page shows the same message for every email, so it never tells which emails have an account.
- **Set a new password** (`/reset-password`, the path the backend's email links to): one new-password field with the show / hide button. The token from the link is kept in memory and taken out of the address bar as soon as the page loads; the page is never cached and its HTML never contains the token. Too short (under 8 characters) or too long (over 72 bytes) is said before anything is sent, with the backend's own words.
- **After the reset** the backend has ended every session of the account, so the app signs out here too and opens the login page with "Your password was changed. Sign in with your new password." A used or expired link says so and offers a new one. A 429 keeps the button off for the `Retry-After` seconds; a double submit sends one request.
- **Mock (`MOCK_AUTH=true`):** the reset link is printed in the server console (there is no email); the new password works until the server restarts.
- Rules: `auth-pages.md` (new), `ssr-server.md`, `client-state-api.md`, `testing.md`. 50 new behaviour tests (pages, service, password check, mock, SSR, login notice); no existing test changed.

## 1.0.2 · 2026-12-09 · enhance · AD-18

- **`/healthz` now says which version is running**, in the same shape as the Go backend's: `{"jsonapi":{"version":"1.1"},"meta":{"status":"up","version":"1.0.2"},"links":{"self":"/healthz"}}` instead of the plain text `ok`. After a deploy, `curl -s https://<domain>/healthz` shows the live FE version, like the backend's.
- **`deploy.sh` passes only when the new container reports the version just deployed**, not just any answer, and on failure prints the last `/healthz` answer next to the log lines.
- 1 new behaviour test (the exact text `deploy.sh` waits for is what the app answers); 4 changed (they checked for `ok`, now for status up and the version in the backend's shape).

## 1.0.1 · 2026-12-09 · feature · AD-13

- **Every page shows the app version in its footer** ("Version 1.0.1"), also under the error screen of a page that crashed, so a bug report can name the version.
- **`package.json` is the only version source.** webpack puts it into the client and the server bundle alike (SSR and hydration show the same number), and the Docker image is tagged with it. Only the version string goes into the bundle, never the rest of `package.json`.
- **Every commit bumps the patch and adds an entry here**, titled `[type][AD-xx?][x.y.z] summary`.
- 8 new behaviour tests: footer on a page, for a signed-in user and under the error screen; the server-rendered footer; the client and the server webpack config each put the `package.json` version in; the app reads that version; it is a plain `x.y.z`.
