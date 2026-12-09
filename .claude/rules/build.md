---
paths:
  - "webpack.*.js"
  - "babel.config.js"
  - "postcss.config.js"
  - "tsconfig.json"
  - "package.json"
---
# Build

- `webpack.client.js`: browser bundle `dist/client/_app/bundle.<hash>.js` + extracted CSS `_app/styles.<hash>.css` (MiniCssExtractPlugin, PostCSS with Tailwind v4), `clean: true`. **AD-10:** the names carry a content hash, so a page only ever loads the files it was built with (a cached old `bundle.js` next to new HTML failed to hydrate: dead buttons until a refresh). `ClientAssetsManifestPlugin` (`webpack.assets.js`) writes their URL paths to `dist/client-assets.json` (outside `dist/client`, so it isn't served) and fails the build unless there is exactly one `_app/*.js` and one `_app/*.css`: code splitting needs a manifest change first. The server reads it at startup (`src/server/clientAssets.ts`, `readClientAssets`) and refuses to start without it.
- `webpack.server.js`: Node bundle `dist/server/server.js` (`target: "node"`, deps externalized with `webpack-node-externals`, CSS imports dropped with `ignore-loader`).
- Both put `__APP_VERSION__` (the `package.json` version) in with `DefinePlugin`: AD-13, `versioning.md`.
- Both use Babel (`preset-env`, `preset-react`, `preset-typescript`); `tsc --noEmit` (`npm run typecheck`) does type checking only.
- **JSX runtime is automatic in both** (`preset-react` `runtime: "automatic"`, tsconfig `"jsx": "react-jsx"`): files never import React just for JSX, and Biome removes such imports as unused. If Babel falls back to the classic runtime, every SSR page throws "React is not defined" (500) while tests and the build still pass. `src/test/babelJsx.test.ts` guards this.
- No hot reload: `npm run dev` rebuilds and restarts on every change (nodemon); open tabs refresh via live reload.
- Tests use Vitest's own transform (`vitest.config.mts`), not webpack/Babel.
- `package-lock.json` is committed and CI uses `npm ci`: commit lockfile changes together with `package.json` changes.
