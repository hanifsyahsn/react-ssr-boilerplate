---
paths:
  - "src/**/*.css"
  - "src/**/*.tsx"
  - "src/server/render.tsx"
  - "src/assets/**"
  - "webpack.*.js"
---
# Fonts (recommendation from server app M, owner 2026-12-10)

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

**Today in the boilerplate (differs from the above):** the whole page uses `'Roboto Mono', monospace` from Google Fonts (`html, body` in `src/styles/global.css`, the `<link>` to `fonts.googleapis.com` in `src/server/render.tsx`). Not changed yet: aligning it (system stacks, dropping the Google Fonts request) is the owner's call.
