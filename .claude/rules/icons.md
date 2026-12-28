---
paths:
  - "public/**"
  - "webpack.public.js"
  - "src/server/render.tsx"
  - "src/test/publicFiles.test.ts"
---
# Favicon, icons and the web app manifest (since 1.0.36)

`public/` is copied into the client build as it is and served at a fixed address (`public/favicon.ico` → `/favicon.ico`), revalidated on every use. Files only: a hidden one (`.DS_Store`, `.env`) is left out, a folder fails the build. **Whatever is in it is public.** Only for what browsers ask for by name: anything the code names belongs in `src/`, with a hash (AD-10). Without a `/favicon.ico` file every visit asks the server to render a page called that.

**The icons are placeholders.** A new app replaces all of them and keeps the names and sizes (the test checks them):

| File | Size | For |
|---|---|---|
| `favicon.svg` | any | browser tab |
| `favicon.ico` | 16, 32, 48 | browsers without SVG icons |
| `apple-touch-icon.png` | 180, **no** transparency or round corners (iOS cuts them) | iPhone home screen |
| `icon-192.png`, `icon-512.png` | 192, 512 | Android, desktop install |
| `icon-maskable-512.png` | 512, full background, drawing inside the middle 80 % | Android's own shapes |

`manifest.webmanifest`: `name` equals the page title (tested), `short_name` at most 12 characters, the two colours.

**What it changes for users:** a browser may offer to install the app; installed, it opens in its own window without an address bar or back button, so every page needs a way back in the page itself. There is no offline mode (the service worker only does push, AD-41).

**iPhone push** (`web-push.md`) works only in an app added to the home screen, for which this is the first condition. Not tested on a real iPhone.
