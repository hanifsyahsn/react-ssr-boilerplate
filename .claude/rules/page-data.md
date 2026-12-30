---
paths:
  - "src/pages/**"
  - "src/hooks/**"
  - "src/types/routing.ts"
  - "src/service/apiReader.ts"
  - "src/server/pageData*"
  - "src/server/app.tsx"
  - "src/matchRoute.ts"
  - "src/test/fixtureRoutes.tsx"
---
# Data a page is about (`fetchData` + `usePageData`, since 1.0.44)

The first HTML already holds the page's data; the browser loads it only on a page change inside the app, or when the server could not get it. A page with an id in its address, complete (`Note` in `src/test/fixtureRoutes.tsx` is this one, tested):

```tsx
const Note: PageComponent = () => {
    const { id = "" } = useParams();
    const { data, error, reload } = usePageData(`note:${id}`, (signal) => getNote(id, { signal }));
    usePageHead({ title: data?.title }); // the tab and link previews (`page-shell.md`)
    ...
};
Note.fetchData = async ({ params, api, keep }) => {
    const id = params.id ?? "";
    keep(`note:${id}`, await getNote(id, { api }));
};
```

- **One service function for both sides:** it takes `{ api, signal }: ReadOptions` (`src/service/apiReader.ts`, with the example) and defaults to the browser's `api`. Encode every id in the path. The endpoint goes into `API_ALLOWLIST` (AD-17) once, for both.
- **`fetchData` gets** `params`, `query`, `user` (null for a guest), `api`, `signal`, `keep`, `store`. `api` reads as the visitor: cookies, `X-Forwarded-For`, User-Agent, request id. It answers what the browser would get, so a path the proxy would refuse is a 404 here too. In mock mode it reads through this server itself.
- **The key** names the record and must be the same in `keep` and `usePageData`; `keep` takes plain JSON (it goes through Redux and into the HTML: only what the page shows). For several answers use several keys.
- **A page is its path and its query** (`pageAddress`): `/notes?id=1` and `/notes?id=9` are two. What was loaded, or found missing, for one never counts for the other.
- **`usePageData` takes the server's answer over on the first page** and removes it from the store, so coming back later asks again. The rest is `useApi` (AD-33): `reload`, `keepData`, late answers dropped.
- **Let errors through**, never catch them in `fetchData`:
  - **404** → status 404 and "Page not found", in the browser too (`missingPage` in the store, `NotFoundScreen`). So only for the record the page is about: for anything that may be missing on a page that exists, catch it, and use `useApi`.
  - **anything else, or slower than 3 s in all** (`PAGE_DATA_TIMEOUT_MS`) → the page goes out with 200 and without that data, the browser asks itself and shows its own error. A failure (5xx, network, timeout, a bug in `fetchData`) leaves one `[ssr] page data failed` line, a 4xx none. Before 1.0.44 an error here was the AD-28 500 page. Why not any more: a slow or failing backend must not take pages down that can still load in the browser. What was kept before the failure stays.
- **So a page must render without data too** (`data` undefined): that is also what a visitor sees on a page change.
- **Several answers: `Promise.all`**, not one `await` after the other: 3 s is for all together. A promise nobody waits for is logged (`[server] unhandled rejection`) and does not end the process.
- **Not on the server:** what depends on the visitor's time zone or language (the device list's dates), or hydration doesn't match. A `protected` page's `fetchData` runs only for a confirmed user.
- When one call fails or the time is up, the page's other calls are ended too.
- Logout and an ended session forget `pageData` and `missingPage`; what a public page already shows of the user is the page's: pass the key `null` for a guest (AD-33).

Tests: `src/server/pageData.test.ts` (against a fake backend), `src/hooks/usePageData.test.tsx` (whole app in jsdom), `src/client/pageData.test.tsx` (hydration without a second request).
