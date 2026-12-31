---
paths:
  - "webpack.*.js"
  - "src/server/readableStack*"
  - "babel.config.js"
  - "postcss.config.js"
  - "tsconfig.json"
  - "package.json"
  - "scripts/**"
  - ".github/workflows/**"
---
# Build

- `webpack.client.js`: browser bundle `dist/client/_app/bundle.<hash>.js` + extracted CSS `_app/styles.<hash>.css` (MiniCssExtractPlugin, PostCSS with Tailwind v4; plugin order and AD-14 in `css-older-browsers.md`), `clean: true`. **AD-10:** the names carry a content hash, so a page only ever loads the files it was built with (a cached old `bundle.js` next to new HTML failed to hydrate: dead buttons until a refresh). `ClientAssetsManifestPlugin` (`webpack.assets.js`) writes their URL paths to `dist/client-assets.json` (outside `dist/client`, so it isn't served); what it holds and when it fails the build: "Files of the client build" below. The server reads it at startup (`src/server/clientAssets.ts`, `readClientAssets`) and refuses to start without it.
- `PrecompressPlugin` (`webpack.precompress.js`, production only): `<name>.br` and `<name>.gz` next to every `_app/*.js` / `*.css`, made once at the strongest level; a copy that isn't smaller is left out. Served by `precompressed.ts` (`ssr-server.md` item 7).
- **Source maps of a production build are never public** (AD-43, since 1.0.56): `PrivateSourceMapsPlugin` (`webpack.sourceMaps.js`) takes them out of the client build and writes them to `dist/source-maps`, where only the server reads them, for the stacks in reported errors (`ssr-server.md` item 8e). Files, lines and names only, never the source text (`noSources`). The server's own map lies next to `server.js` and is read by Node (`--enable-source-maps` in `npm start`, the `Dockerfile` and `npm run dev`). `check:image` fails when a map is among the public files or holds source text. **A minifier can lose places:** webpack 5.114 has one of its own (no longer Terser), and up to 5.114.4 it left half of the login page without any, and could drop calls; `e2e/client-errors.spec.ts` measures the built files.
- Fonts named in the CSS (`.woff2`) → `_app/<name>.<hash>.woff2` (AD-35, `fonts.md`): cached like the bundle, not in the manifest.
- Second client entry `sw` → `dist/client/sw.js` (AD-41, `web-push.md`): a fixed name at the root, outside `_app/`, so not in the manifest.
- `webpack.server.js`: Node bundle `dist/server/server.js` (`target: "node"`, deps externalized with `webpack-node-externals`, CSS imports dropped with `ignore-loader`).
- Both put `__APP_VERSION__` (the `package.json` version) in with `DefinePlugin`: AD-13, `versioning.md`.
- Both use Babel (`preset-env`, `preset-react`, `preset-typescript`); `tsc --noEmit` (`npm run typecheck`) does type checking only.
- **JSX runtime is automatic in both** (`preset-react` `runtime: "automatic"`, tsconfig `"jsx": "react-jsx"`): files never import React just for JSX, and Biome removes such imports as unused. If Babel falls back to the classic runtime, every SSR page throws "React is not defined" (500) while tests and the build still pass. `src/test/babelJsx.test.ts` guards this.
- **`npm run dev`** (`scripts/dev.js`, since 1.0.47): webpack in watch mode for both builds, then the server starts again if something came out different; open tabs take the change over or refresh (next item). A save is rebuilt in about a second (before, nodemon ran two full builds: 11 to 20 s on the same machine) and is in the open tab after one or two (a refresh: three or four). With an error in the code the last version that worked keeps running. The server is stopped by closing its channel (`disconnect`), which lets it finish an answer: a signal ends it at once on Windows, and a tab that was refreshing at that moment stayed blank. **Start it again yourself** after a change to a webpack / Babel / PostCSS config, `package.json` or an installed package; a changed `.env` counts from the server's next start, so after the next change to the code. A build plugin of ours adds its error to `compilation.errors`, never throws it: a thrown one ends webpack's watch mode.
- **Hot replacement (since 1.0.66, development only):** `webpack.hot.js` turns the client config into two builds: the app with webpack's HMR and React Fast Refresh, and the service worker without (hot code in it would make the browser install it anew at every save). Only `scripts/dev.js` reads that file; `e2e/checkBuild.ts` refuses a production build that has any of it.
  - **Flow:** a save → both builds → the server starts again (so the next full load has the new HTML) → the live reload stream says `<build id> <webpack's hash> <stylesheet>` → `src/client/hotUpdate.ts` takes the steps to that hash. The page loads again when it can't: a changed module nobody accepts (store, routes, a page file with another export than components), no way from this tab's build (`npm run dev` was started again), or nothing new for the browser (server code).
  - The stylesheet is swapped by `hotUpdate.ts`, since its name is hashed. The loader's own way is off (`NoHotLoadersPlugin`): it writes the time into every build, so each save would look like a change for the browser.
  - `dev.js` keeps every `*.hot-update.*` file of the session, for a tab that was asleep. They are named after the build **before**, so `npm run dev` started again on the same code uses a name a second time (measured: within a session never, also not when a change is undone): they stay out of `_app/`, which browsers cache for a year.
  - A save that changes a component **and** server code at once is swapped, so what only the server changed shows at the next refresh.
  - Test: `e2e/hot.spec.ts`, in a copy of the project with its `.gitignore`: without that Tailwind scans `dist/` too and every build sets off the next.
- Tests use Vitest's own transform (`vitest.config.mts`), not webpack/Babel.
- `package-lock.json` is committed and CI uses `npm ci`: commit lockfile changes together with `package.json` changes.

## Node version (AD-36)

- Always a Node LTS that still gets security fixes, moved **before** its end-of-life date. Now **24** (ends 2028-04-30); next is 26 (LTS since 2026-10, ends 2029-04). Dates: https://nodejs.org/en/about/previous-releases.
- One major in four places, changed together: Dockerfile `ARG NODE_IMAGE`, CI `node-version`, `package.json` `engines` (`>=<major>`, only a warning in npm) and `@types/node` (so typecheck refuses an API production lacks). `src/test/nodeVersion.test.ts` fails when one is left behind.
- **The image is one exact one** (`node:<x.y.z>-alpine<a.b>@sha256:…`, since 1.0.45): a server builds on what CI has tested, never on what a tag points to that day. **`npm run audit:node`** (`scripts/node-release.js`, in the audit workflow, so weekly too) fails once Node publishes a newer security release of the same major: without it a pinned image would keep a known hole unnoticed. It asks nodejs.org for the list of releases and knows Node only, not Alpine's own packages: a move to the newest release brings those along.
- **To move on:** the newest `24.x.y` on nodejs.org, then `docker buildx imagetools inspect node:<x.y.z>-alpine<a.b>` for the first `Digest:` (the one for all platforms), change `NODE_IMAGE`, run `npm run check:image`.
- A developer machine may run a newer Node, so before moving run `npm run check` and the Docker build on the new major itself (container), then `/healthz` and a mock login on the image.
- `@types/node` 22 also typed newer JavaScript (`Array.prototype.at`) that tsconfig's `lib: ES2019` leaves out on purpose; 24 doesn't. Such a typecheck error means client code uses something older browsers lack: change the code, not `lib`.

## Dependency audit (AD-38)

- `npm run audit:prod` (`scripts/audit.js`): exit 1 on a high / critical advisory in a production dependency that `scripts/audit-exceptions.json` doesn't accept, or on an accepted one past its `reviewBy` date; exit 2 when the audit can't run (registry down, broken list). Reads `package-lock.json`, needs no install.
- `npm run audit:all` (since 1.0.63, the same script and list): every package, the build and test tools too, but only a **critical** advisory fails. The tools never reach a server and a "high" there is mostly a slow pattern fed by our own files; a package that was taken over is reported as critical, and that one runs on our computers and in the CI.
- Both run in `.github/workflows/audit.yml`: every push and pull request, and Mondays, since advisories appear without a change here. A workflow of its own, so a new advisory never hides lint and test results. Not in `npm run check`, which works offline.
- GitHub runs the schedule only on the default branch and turns it off after 60 days without activity in a public repo (re-enable it in the Actions tab).
- **When it fails:** update the package (same major) first. No fix, or only a major: check whether the vulnerable code is reached. Not reached or guarded: add the GHSA id with that reason and a `reviewBy` about three months ahead. Reached: fix it, never accept it.
- **Overdue:** check the reason against the code again, then move the date. **`unused` line:** that audit doesn't report it; not named by the other one either: delete the entry.
- A moderate advisory never blocks. Listing one records the verdict, and keeps CI green if its severity is raised later.

**The rest of the Docker image** (since 1.0.60): `npm run audit:image` (`scripts/audit-image.js`, the same workflow, so weekly too) builds the image and lets Grype look for known holes in Alpine's packages and in Node. It fails on a high or critical one **that has a fix**; one without is only named. npm packages are left to `audit:prod`. Needs Docker; the first run downloads about 100 MB (minutes on a slow line), kept in the Docker volume `image-audit-db`.
- The base image is pinned and lags behind Alpine, so the Dockerfile runs `apk upgrade` in the same step as `npm ci`: that step runs again for every version. A server that builds needs `dl-cdn.alpinelinux.org` besides the npm registry; without it the build stops, and the running container stays.
- **When it fails:** run `./build.sh` for a new version (Alpine's fixes come by themselves). Still there, or in Node: move `NODE_IMAGE` on (above). Neither helps and the code isn't reached: `scripts/audit-image-exceptions.json`, the same form as the other list, with the CVE or GHSA id.
- **Grype, not Trivy:** Trivy's own releases and images were taken over in March 2026 (GHSA-69fq-xp46-6x23). Whichever it is, a scanner is pinned by its digest and gets the saved image to read, never the Docker socket or this folder. To update it: newest release of `anchore/grype`, `docker buildx imagetools inspect ghcr.io/anchore/grype:v<x.y.z>`, first `Digest:`.

## Files of the client build (since 1.0.33)

- **One file per page:** `src/routes.ts` wraps every page in `lazyPage("<name>", () => import(/* webpackChunkName: "page-<name>" */ …))`; the two names must be equal (tested). Never import a page statically anywhere else in client code, or it moves into the bundle.
- **`vendor`** holds the packages, apart from our own code (`bundle`): a deploy that changes only our code leaves it in the browser's cache, so a returning visitor loads about 16 KB instead of 117 KB. Code that several pages share gets a numbered file of its own.
- **One stylesheet for all pages** (cache group `styles`): a page's own would come after its server HTML and show it unstyled first. The manifest plugin fails the build on a second one.
- **Size budget** (since 1.0.59): `npm run check:size` fails when what every page loads (`vendor` + `bundle` + styles) or one page's own code is over `scripts/size-budget.json`, in kB as sent (Brotli; fonts and pictures aren't counted). Now 115.6 of 125 and 2.8 of 5. Over it: import the thing only on the page that needs it, load it later with `import()`, or take a smaller package. Raise the budget only on purpose, with the reason in `LOGBOOK.md`; lower it after a clean-up. An app sets its own numbers: about 8% over what it has.
- `dist/client-assets.json`: `{ js: [vendor, bundle], css, pages: { <name>: [files] } }`. The server puts the scripts of the page asked for into its HTML, next to the bundle.
- The server build stays one file (`LimitChunkCountPlugin`).
- Reasons, loading and what happens after a deploy: `ssr-server.md`, "Pages as files of their own".

## Dependency updates

- **The update bot** (Dependabot, `.github/dependabot.yml`, since 1.0.60; works only on GitHub and from `master`): every Monday pull requests for npm packages and the actions of the workflows, a version at least a week old, all small ones together. It never merges. Take one by hand on a branch: the same version changes, a patch bump and a `LOGBOOK.md` entry, then close the bot's. Majors it must not offer are in its file with the reason. Not the Node image: that is `audit:node`. A repo on another Git server runs `npm outdated` once a month instead.
- Same-major updates: raise each range's floor to the installed version (`^x.y.z`), then `npm audit fix` (never `--force`: it installs majors). Biome stays pinned exact (`linting.md`). A major upgrade is its own change with its own review.
- Check every advisory left over: does the code path reach this app? Record the verdict in the LOGBOOK entry. Measure a ReDoS on the built server (`curl` timing) instead of guessing.
- **Accepted:** production advisories, with the reason, are in `scripts/audit-exceptions.json` (AD-38, above): none since React Router v7 (1.0.32).
- **React Router v7 (1.0.32), library mode only:** `BrowserRouter`, `StaticRouter`, `<Routes>`, everything imported from `react-router` (`react-router-dom` and its `/server` are gone). No framework mode, no data router, no Vite: `routes.ts` and the server's own matching stay the source. Moving a v6 repo: swap the package, replace the import paths, empty the four v6 entries in `audit-exceptions.json`; nothing else changed here. v7 always wraps a navigation in a React transition. The bundle grew by 6 KB compressed.
- **`dependencies` = what the app's own code imports, nothing else** (since 1.0.42; `src/test/dependencies.test.ts` keeps the two equal): the image installs only that list. Loaders, PostCSS plugins and types go into `devDependencies`. Before, `postcss-loader` and its like brought webpack and TypeScript into the image; `npm run check:image` now refuses them.
- **Majors taken in 1.0.38:** Babel 8, webpack-cli 8, Vitest 5, MSW 3, jsdom 31, jest-dom 8, dotenv 18, path-to-regexp 9, postcss-custom-media 12, postcss-import 17. A repo that follows has two things to do, the rest is only the version:
  - **Babel 8 without `targets` follows today's common browsers** (Babel 7: ES5). `babel.config.js` names them: iOS / Safari 14.5, Chrome / Edge 85, Firefox 79, what the packages in `vendor` need anyway. Tested (`browserSupport.test.ts`).
  - **MSW 3 renamed `onUnhandledRequest` to `onUnhandledFrame`**; the old name is ignored, so a forgotten request goes out to the real network. Tested (`networkGuard.test.ts`).
- **Not taken: http-proxy-middleware 4** (stays 3). It hands our allowlist a tidied path (`/api/./me` arrives as `/api/me`, so AD-17 lets it through) and no longer adds the connecting address to `X-Forwarded-For`. Two tests in `app.test.ts` catch it. Taking it means matching on the raw request URL and writing the forwarded headers ourselves: its own change with a high review.
- Waiting: React Router 8, `@types/node` 26 (only together with Node 26, AD-36).
