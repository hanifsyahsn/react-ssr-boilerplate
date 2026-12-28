---
paths:
  - "src/**/*.css"
  - "src/**/*.tsx"
  - "src/server/render.tsx"
  - "src/assets/**"
  - "webpack.*.js"
---
# Fonts (AD-35, optional default)

**Scope (AD-35, Optional):** this is the boilerplate's **default**. A derived repo may choose its own fonts (brand fonts, another stack); nothing here binds it. System fonts everywhere since 1.0.9 (owner 2026-12-10); **codes in JetBrains Mono since 1.0.27 (owner 2026-12-28)**.

1. **UI text: system fonts, nothing downloaded.** `@theme { --font-sans: "Segoe UI", Arial, Helvetica, sans-serif; }` in `src/styles/global.css` (the same stack as server app M), applied to `html, body` with `font-weight: 400`. No Google Fonts, no font CDN, no font `<link>` in the HTML. The AD-28 500 page (`errorPage.ts`, no stylesheet) writes the same stack inline.
2. **Codes and fixed-width values: JetBrains Mono, our own files**, through the `font-mono` utility (or `var(--font-mono)` in plain CSS): OTP codes, ids, tokens shown to the user, code samples. `--font-mono` is `"JetBrains Mono"` followed by Tailwind's default stack, which shows until the font has loaded. **Ligatures are off** (`--font-mono--font-feature-settings: "calt" 0`): JetBrains Mono draws `->`, `--`, `://`, `!=` as one sign, wrong for a code read character by character. The utility sets it; plain CSS that uses `var(--font-mono)` must add `font-feature-settings: "calt" 0` itself. First use: the login code field (`className="font-mono"`). Never for ordinary text.
3. **A font that isn't a system font is self-hosted**, never fetched from a CDN (JetBrains Mono here; server app M's Arimo, which must break lines like the backend's PDF):
   - the `.woff2` files in `src/assets/fonts/<font>/`, copied byte for byte, with the font's `LICENSE` and a `SOURCE.md` (package version, licence, a SHA-256 per file). To update: replace the files and the table together;
   - `.gitattributes` has `src/assets/fonts/** -text`: a checkout that changes line endings would change the hash of `LICENSE`;
   - `@font-face` with `font-display: swap` and `unicode-range` split into latin and latin-ext: a browser downloads a file only on a page that shows such text. Check that the ranges don't overlap on plain letters: `@fontsource-variable/jetbrains-mono` 6.x puts the space in every subset, so 5.3.1 is used;
   - webpack `{ test: /\.woff2$/, type: "asset/resource", generator: { filename: "_app/[name].[contenthash:8][ext]" } }`: under `/_app/`, so the AD-10 rules apply (a year, `immutable`; a missing name is a 404).
   - A variable font (one file, weights 100 to 800) instead of a file per weight.
   - No CSP change: `default-src 'self'` covers our own fonts (AD-40). A font CDN would need its origins there.

Why: system fonts render at once; one shared monospace font makes codes look the same on Windows, Mac and phones (the system one differs per device), with clearly different `0` / `O` and `1` / `l`; our own file means no third-party request leaking visitors to a font CDN and nothing that fails behind an internal network.

A Tailwind utility (layer `utilities`) loses to plain unlayered CSS such as `.login-field input`: set the font with the utility only where no plain rule sets `font-family`.

**Tests:** `src/test/fonts.test.ts` (both stacks, no ligatures, only our own files, no overlap of the two files, SHA-256 against `SOURCE.md`, hashed names under `/_app/`, the 500 page), "SSR: fonts" in `app.test.ts` (the only `<link>` is the app's own stylesheet), the code field's `font-mono` in `LoginPage.test.tsx`. jsdom loads no fonts, so **check in a real browser** after a change (Edge 2026-12-28, 8/8): the code field renders in it (its text width differs from Consolas) with ligatures off, home and the password step download no font, the code step only the latin file, no `[csp]` line.
