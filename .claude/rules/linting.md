---
paths:
  - "src/**"
  - "biome.json"
  - "package.json"
  - ".github/workflows/**"
---
# Linting and formatting (Biome) — architecture decision

**Decision (2026-11-10):** lint with [Biome](https://biomejs.dev) (`@biomejs/biome`, pinned exact), config in `biome.json`. **Since 1.0.52 (owner, 2026-12-30) Biome formats too**; assist (import sorting) stays off.

**Why Biome, not ESLint:**
- We use TypeScript 7 (native compiler). `typescript-eslint` 8.x peers on `typescript <6.1`, so ESLint+TS would need forced installs and type-aware rules can break. Biome has its own parser and does not depend on the TS compiler.
- One dependency, no plugin graph to keep in sync; ~50 ms for the whole repo.
- Covers what we need: React domain (rules of hooks, exhaustive deps, components defined inside functions), a11y, unused imports/vars, `node:` protocol, `import type`, and Tailwind v4 directives in CSS.
- Trade-off accepted: fewer niche plugins than ESLint, and no React Compiler lint rules. Revisit if typescript-eslint supports TS 7 and we need a rule Biome lacks.

**Formatting:**
- `npm run format` writes, `npm run format:check` only looks; the second is part of `npm run check` and CI. In WebStorm: the Biome plugin with "format on save".
- TypeScript, JavaScript and CSS: 4 spaces, lines up to 120, double quotes, `es5` trailing commas. Markdown, YAML and JSON are left alone: their line breaks carry meaning or belong to npm.
- **LF everywhere** (`.gitattributes`): before, Windows had CRLF and CI LF, so the same file differed per computer. After pulling 1.0.52 on Windows an editor may still show CRLF in files git didn't touch: `npm run format` puts that right.
- Never mix a formatting change with another one. The commit that formatted everything is named in `.git-blame-ignore-revs`, so `git blame` still shows who wrote a line (GitHub reads it by itself; locally `git config blame.ignoreRevsFile .git-blame-ignore-revs`).
- **A derived repo takes it as its own commit:** copy the settings and `.gitattributes`, run `npm run format`, and compare the production build from before and after: the scripts must be the same byte for byte, the styles except for spaces and capitals in colours. A test that reads code as text may need to allow a line break. Do it before porting anything later than 1.0.51, or every diff is full of line breaks.

**Rules:**
- `recommended` preset + `react` and `test` domains. Test files and `src/test/**` may use `!` and `any`.
- CI and `npm run check` run `npm run lint` (`--error-on-warnings`): warnings fail the build, so fix or suppress, never leave them.
- Suppress a false positive inline with a reason: `// biome-ignore lint/<group>/<rule>: <why>` (example: the `void` thunk arg in `src/store/index.ts`).
- Functions named `useXxx` are treated as React hooks. Don't use that prefix for non-hook helpers (that's why the MSW helper is `setupMswServer`).
- `npm run lint:fix` applies safe fixes only. Unsafe fixes (`--unsafe`, e.g. removing unused imports) can leave a blank first line: review the diff.
- **Before adopting Biome in a repo whose Babel uses the classic JSX runtime** (`"@babel/preset-react"` without `runtime: "automatic"`), switch Babel to automatic first. Biome removes `import React` as unused, and with the classic runtime every SSR page then throws "React is not defined" while tests and the build still pass. That happened here in the Biome commit and stayed unnoticed until a real-browser check (see `build.md`).
- `biome migrate` in 2.6 turned `"recommended": true` into `"preset": "none"`. After any migrate, check that the preset is still `recommended`.
