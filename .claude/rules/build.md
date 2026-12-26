---
paths:
  - "webpack.*.js"
  - "babel.config.js"
  - "postcss.config.js"
  - "tsconfig.json"
  - "package.json"
---
# Build

- `webpack.client.js`: browser bundle `dist/client/_app/bundle.<hash>.js` + extracted CSS `_app/styles.<hash>.css` (MiniCssExtractPlugin, PostCSS with Tailwind v4; plugin order and AD-14 in `css-older-browsers.md`), `clean: true`. **AD-10:** the names carry a content hash, so a page only ever loads the files it was built with (a cached old `bundle.js` next to new HTML failed to hydrate: dead buttons until a refresh). `ClientAssetsManifestPlugin` (`webpack.assets.js`) writes their URL paths to `dist/client-assets.json` (outside `dist/client`, so it isn't served) and fails the build unless there is exactly one `_app/*.js` and one `_app/*.css`: code splitting needs a manifest change first. The server reads it at startup (`src/server/clientAssets.ts`, `readClientAssets`) and refuses to start without it.
- `webpack.server.js`: Node bundle `dist/server/server.js` (`target: "node"`, deps externalized with `webpack-node-externals`, CSS imports dropped with `ignore-loader`).
- Both put `__APP_VERSION__` (the `package.json` version) in with `DefinePlugin`: AD-13, `versioning.md`.
- Both use Babel (`preset-env`, `preset-react`, `preset-typescript`); `tsc --noEmit` (`npm run typecheck`) does type checking only.
- **JSX runtime is automatic in both** (`preset-react` `runtime: "automatic"`, tsconfig `"jsx": "react-jsx"`): files never import React just for JSX, and Biome removes such imports as unused. If Babel falls back to the classic runtime, every SSR page throws "React is not defined" (500) while tests and the build still pass. `src/test/babelJsx.test.ts` guards this.
- No hot reload: `npm run dev` rebuilds and restarts on every change (nodemon); open tabs refresh via live reload.
- Tests use Vitest's own transform (`vitest.config.mts`), not webpack/Babel.
- `package-lock.json` is committed and CI uses `npm ci`: commit lockfile changes together with `package.json` changes.

## Node version (AD-36)

- Always a Node LTS that still gets security fixes, moved **before** its end-of-life date. Now **24** (ends 2028-04-30); next is 26 (LTS since 2026-10, ends 2029-04). Dates: https://nodejs.org/en/about/previous-releases.
- One major in four places, changed together: Dockerfile `ARG NODE_VERSION`, CI `node-version`, `package.json` `engines` (`>=<major>`, only a warning in npm) and `@types/node` (so typecheck refuses an API production lacks). `src/test/nodeVersion.test.ts` fails when one is left behind.
- A developer machine may run a newer Node, so before moving run `npm run check` and the Docker build on the new major itself (container), then `/healthz` and a mock login on the image.
- `@types/node` 22 also typed newer JavaScript (`Array.prototype.at`) that tsconfig's `lib: ES2019` leaves out on purpose; 24 doesn't. Such a typecheck error means client code uses something older browsers lack: change the code, not `lib`.

## Dependency updates

- Same-major updates: raise each range's floor to the installed version (`^x.y.z`), then `npm audit fix` (never `--force`: it installs majors). Biome stays pinned exact (`linting.md`). A major upgrade is its own change with its own review.
- Check every advisory left over: does the code path reach this app? Record the verdict in the LOGBOOK entry. Measure a ReDoS on the built server (`curl` timing) instead of guessing.
- **Accepted as of 1.0.11** (`npm audit` reports 4): nodemon → minimatch (dev only). React Router v6 (fixed only in v7) has four: data-router `redirect()` / SSR error hydration (n/a, declarative mode); backslash / tab open redirect in `navigate` and `<Link>` (covered: AD-37, `safeNext` in `src/service/loginNext.ts`); quadratic matching of slash runs (covered by the 414 page path guard, `MAX_PAGE_PATH_LENGTH` in `src/server/app.tsx`). **Moving to React Router v7:** these four go away; revisit the guard.
- TypeScript is in the production image (27 MB, never loaded): `postcss-loader`, a build tool listed in `dependencies`, brings it through `cosmiconfig`. Node 20's npm 10 installed only its small wrapper, npm 11 the platform binary too. Moving the build tools to `devDependencies` would drop it (not done).
- Waiting majors (not before the next service is created): Vitest 5, path-to-regexp 9, dotenv 18, `@types/node` 26 (only together with Node 26, AD-36), React Router 7, webpack-cli 7, postcss-custom-media 12.
