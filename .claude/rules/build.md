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

## Dependency updates

- Same-major updates: raise each range's floor to the installed version (`^x.y.z`), then `npm audit fix` (never `--force`: it installs majors). Biome stays pinned exact (`linting.md`). A major upgrade is its own change with its own review.
- Check every advisory left over: does the code path reach this app? Record the verdict in the LOGBOOK entry. Measure a ReDoS on the built server (`curl` timing) instead of guessing.
- **Accepted as of 1.0.11** (`npm audit` reports 4): nodemon → minimatch (dev only). React Router v6 (fixed only in v7) has four: data-router `redirect()` / SSR error hydration (n/a, declarative mode); backslash open redirect in `navigate` (covered: `safeNext` in `src/service/loginNext.ts`); quadratic matching of slash runs (covered by the 414 page path guard, `MAX_PAGE_PATH_LENGTH` in `src/server/app.tsx`). **Moving to React Router v7:** these four go away; revisit the guard.
- Waiting majors (not before the next service is created): Vitest 5, path-to-regexp 9, dotenv 18, `@types/node` 26 (keep it at the runtime's Node major), React Router 7, webpack-cli 7, postcss-custom-media 12.
