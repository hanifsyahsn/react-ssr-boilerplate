---
paths:
  - "src/**/*.css"
  - "src/**/*.tsx"
  - "src/server/render.tsx"
  - "src/assets/**"
  - "webpack.*.js"
---
# Fonts (AD-35 optional default, as server app M; boilerplate since 1.0.9)

**Scope (AD-35, Optional, owner 2026-12-10):** this is the boilerplate's **default**. A derived repo may change its fonts itself (brand fonts, another stack); nothing here binds it. When a repo adds a non-system font, point 3 is the recommended way.

How server app M handles fonts (its `ui-layout-styling.md`, `editor.md`, `src/styles/global.css`, `webpack.client.js`):

1. **UI text: system fonts, nothing downloaded.** Tailwind v4 `@theme { --font-sans: "Segoe UI", Arial, Helvetica, sans-serif; }` (the same stack as its backend's notification emails), applied with `body { @apply font-sans }`. No Google Fonts, no font CDN, no `<link>` to fonts in the HTML.
2. **Monospace: Tailwind's default `--font-mono`, not overridden**, via the `font-mono` utility (or `var(--font-mono)` in plain CSS):
   `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace`
   (from `@theme default` in `node_modules/tailwindcss/theme.css`). Used for the sign-in code fields: `text-center font-mono text-lg tracking-[0.35em]`. Use it for codes and fixed-width values (OTP codes, ids, tokens shown to the user, code samples).
3. **The one exception: a font that must match something else exactly is self-hosted**, never fetched from a CDN. Server app M's memo editor sheet uses Arimo so it breaks lines like the backend's PDF:
   - the `.woff2` files in `src/assets/fonts/<font>/`, copied byte for byte from their source, with the font's `LICENSE` and a `SOURCE.md` (where they came from, which commit / package version, licence, a SHA-256 per file);
   - a test (`fontFiles.test.ts`) checks every file's SHA-256 against `SOURCE.md` and that no file is missing or extra;
   - `@font-face` per weight / style with `font-display: swap` and `unicode-range` split into latin and latin-ext (the browser downloads only the subset a page uses);
   - webpack `{ test: /\.woff2$/, type: "asset/resource", generator: { filename: "fonts/[name].[contenthash:8][ext]" } }`: hashed names, so they can be cached long like the AD-10 bundle;
   - applied only where needed (the editor sheet), the rest of the UI keeps the system stack.

Why: system fonts render at once (no download, no swap or layout shift, no third-party request leaking visitors to a font CDN, nothing that fails behind an internal network); a self-hosted file is versioned, hashed and checked.

**In the boilerplate (1.0.9):** `src/styles/global.css` sets `@theme { --font-sans: "Segoe UI", Arial, Helvetica, sans-serif; }` (server app M's stack; the Go backend boilerplate's emails set no font) and `html, body { font-family: var(--font-sans); font-weight: 400; }`; `--font-mono` is not overridden; the login code field has `className="font-mono"`. The AD-28 500 page (`errorPage.ts`, no stylesheet) writes the same stack inline. No font `<link>` in `render.tsx` (Roboto Mono from Google Fonts until 1.0.8). Tests: `src/test/fonts.test.ts` (stack, no `--font-mono` override, no `@font-face` / font URL / other `@import`, the 500 page), "SSR: fonts" in `app.test.ts` (the only `<link>` is the app's own stylesheet), the code field's `font-mono` in `LoginPage.test.tsx`. A Tailwind utility (layer `utilities`) loses to plain unlayered CSS such as `.login-field input`: set the font with the utility only where no plain rule sets `font-family`.
