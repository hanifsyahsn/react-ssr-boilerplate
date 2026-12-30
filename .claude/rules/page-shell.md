---
paths:
  - "src/pages/App.tsx"
  - "src/pageTitle.ts"
  - "src/routes.ts"
  - "src/hooks/usePageHead*"
  - "src/components/page-change/**"
---
# Around every page: title, `<main>`, skip link, page change (since 1.0.43)

- **Title:** `title` in the route's entry (`src/routes.ts`), shown as `<title> · <app name>` by `pageTitle()` on both sides: the server puts it in the HTML, `PageChange` sets it when the visitor goes to another page. Every page has its own (tested); only the home page has none and shows the app's name alone. A 404 is always "Page not found", also for a page whose record doesn't exist (`page-data.md`). The app's name is `SITE_NAME` in `src/pageTitle.ts`, the same as `name` in the manifest (tested).
- **A page about one record is named after it** (since 1.0.55): `usePageHead({ title: note?.title, description: note?.summary })` in the page, once, before any early return. The server puts it in the first HTML (from `fetchData`'s answer, `page-data.md`), the browser follows when the data changes; what is missing or empty falls back to the route's `title` / `description`, then to `SITE_DESCRIPTION` (`src/pageTitle.ts`, the same as `description` in the manifest, tested). A 404 says nothing about the record asked for. A user's text is escaped, put on one line, and a description cut at 200 characters.
- **Link previews** (a chat, a search engine): `description`, `og:title` and `og:description` in every page's HTML. The program that makes a preview isn't signed in: for a `protected` page it is sent to the login page and shows that one's name. **So nothing private gets out.** Keep it that way: a page guests can open names no private record. No picture and no canonical address: they need the public address of the site, AD-21.
- **`PageChange` does what a page load does** when the path changes inside the app: title, scroll to the top, focus on the page's `<h1>` (else on `<main>`). Why: React Router only swaps the content, so a screen reader said nothing, the tab kept the old name, and a long page opened half-way down. Back and forward: the browser restores the scroll position itself, so only title and focus. Another query is the same page. A page that focuses a field of its own in an effect keeps that.
- So every page needs one `<h1>`, and nothing may focus a control outside `<main>` on a page change.
- **Skip link** first in `App`, `<main id="main" tabindex="-1">` around the pages: plain HTML, so it works before React runs. Nav and footer stay outside `<main>`. Its style is plain CSS in `global.css`, not Tailwind: without `@layer` (older Safari) it would always show.
- Navigation links are `NavLink`: the current one gets `aria-current="page"`.
- Safari's Tab key passes over links until the user turns that on; that is the browser's setting, the e2e test focuses the link itself there.
- A canonical address, a preview picture and structured data (JSON-LD) are AD-21, not this.

Tests: `src/pageTitle.test.ts`, `src/hooks/usePageHead.test.tsx`, `src/server/pageData.test.ts` ("a page named after its data"), `src/components/page-change/PageChange.test.tsx`, `app.test.ts` (server HTML), `e2e/accessibility.spec.ts` (focus, scroll and back in real browsers).
