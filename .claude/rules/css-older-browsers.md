---
paths:
  - "src/**/*.css"
  - "postcss.config.js"
  - "src/test/postcssPipeline.test.ts"
---
# CSS for older browsers (AD-14, boilerplate since 1.0.12)

**Why:** iOS < 16.5, Chrome < 112 and many in-app WebViews (Instagram, Facebook, TikTok, TV browsers) drop nested rules and range media queries (`(width > 768px)`), often taking the declaration after them along. In static site A that broke the phone menu and a carousel. Reference: static site A's `postcss.config.js` (local `derived-repos.md`).

**Pipeline (`postcss.config.js`, every `.css` through postcss-loader):** `postcss-import` → `@tailwindcss/postcss` → `postcss-custom-media` → `postcss-nesting` → `postcss-media-minmax` → `autoprefixer`. So source CSS may use nesting and `@custom-media` ranges (`src/styles/variables.css`); what ships is plain: `(width > 768px)` becomes `(min-width: 769px)`, `(width <= 480px)` `(max-width: 480px)`. Tailwind lowers its own breakpoints already; our files didn't, so before 1.0.12 the home page's `--medium` block shipped as a range query.

**Newer units need a fallback written by hand** (no plugin does it): `svh` / `lvh` / `dvh` (and `-w`, `-i`, `-b`, `-min`, `-max`), `vi` / `vb`, container units `cqw` / `cqh` / `cqi` / `cqb` / `cqmin` / `cqmax`; negative values and any letter case count too.
- A plain declaration of the **same property first, in the same rule**: `min-height: 100vh; min-height: 100dvh;`. Browsers without the unit drop the second and keep the first.
- Or put the rule inside `@supports (…: 1cqi)`.
- A **custom property** (`--fs: 7cqi`) always parses, so an earlier fallback never applies: it needs `@supports` (or the fallback on the declaration that uses it).

**Tests (`src/test/postcssPipeline.test.ts`):** the pipeline flattens nesting and ranges (custom media included, a range nested in a rule too); every `src/**/*.css` leaves no nested rule and no range query after the pipeline; every source file passes the fallback check above (`missingFallbacks`, with its own cases). A new stylesheet is covered automatically.

**Known edge:** min/max conversion leaves a sub-pixel gap (`max-width: 768px` / `min-width: 769px`): a fractional viewport such as 768.5 px (zoom, some DPRs) matches neither. Accepted, as in static site A.

Out of scope here: `@layer`, `oklch()` / `color-mix()` in Tailwind's output (older Safari drops them; the AD-11 loader uses plain inline CSS for that reason). Revisit if a target browser needs the whole UI.
