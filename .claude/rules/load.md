---
paths:
  - "scripts/measure-load.js"
  - "src/server/{apiProxy,render,app}*"
---
# How many visitors one server can take

`npm run measure:load` (since 1.0.68): the production build with a stand-in backend, asked as fast as a computer can. By hand, not in CI: the numbers say as much about the computer as about the app. Compare two runs on the same one, and measure an app of your own before it is opened to the public (its pages are heavier than these).

**Measured 2026-12-31** (developer laptop, Windows, the visitors on the same computer, two runs of which the slower is given; one Node process, so one core):

| | Per second | Waited (p95) |
|---|---|---|
| A page, guest, 50 at once | 530 | 140 ms |
| A page, signed in, 200 at once, backend 20 ms | 450 | 860 ms |
| An `/api` call, 50 at once, backend 20 ms | 380 | 180 ms |

- No request failed, 1 to 300 at once. Memory went up to 280 MB and down again: a limit (`mem_limit`, `docker-deploy.md`) below 512 MB is too tight.
- A backend that takes 3 s holds up only the pages that ask it: a guest's page still took 3 to 6 ms, with 300 others waiting.
- In visitors: one who opens a page every 10 s and causes three `/api` calls needs about 0.1 page and 0.3 calls a second, so one process carries at most about a thousand of them at the same moment. An estimate, not measured.

**The first limit is the `/api` proxy, on purpose left as it is:** it opens a new connection to the backend for every call (SSR's own `fetch` keeps them). Tried with an `http.Agent` that keeps them: three to four times as many calls, but memory went to 444 MB, twice as much. Whoever needs it:
- the timeouts in `apiProxy.ts` are listeners on the socket and would pile up on one that is used again; that is the likely cause of the memory, not proven;
- an idle connection must be dropped before the backend does it (the Go backend: 120 s), and a call that meets one just closed must be sent again, but only when it changes nothing;
- so its own change, with a high review. Signs that it is time: `/api` calls above about 300 a second, or `EADDRNOTAVAIL` in the log.

**More than one process** (cluster, a second container) comes after that: nothing is kept in the server's memory between requests except the limits of `/csp-report` and `/client-errors` and the live-reload streams (and the metrics, which would count per process), so it would work, but it isn't built.
