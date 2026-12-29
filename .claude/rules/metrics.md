---
paths:
  - "src/server/metrics*"
  - "src/server/startupEnv*"
  - "src/server/requestLog*"
  - "docker-compose.yml"
  - ".env.example"
---
# Metrics for Prometheus and Grafana (since 1.0.54, off by default)

`METRICS_ADDRESS=:9091` in `.env` turns them on; without it nothing is counted and no second port is opened. `src/server/metrics.ts` holds all of it, `createApp({ metrics })` counts, `server.tsx` serves. Tests: `metrics.test.ts`, `startupEnv.test.ts`, `server.test.ts`, and `check:image` reads them from another container.

| Metric | What |
|---|---|
| `http_requests_total{method,route,status}`, `http_request_duration_seconds{method,route}`, `http_requests_in_flight`, `app_build_info{version}` | **the Go backend's own names, labels and buckets** (its decision 0038): one dashboard and one set of alert rules reads both. Never rename them here alone |
| `ssr_render_duration_seconds{route}` | React's work for one page, without the wait for its data: it blocks every other visitor meanwhile |
| `ssr_failures_total{kind}` | `session_check`, `page_data` (the page still went out, so its status is 200), `render` (the AD-28 500 page) |
| `browser_reports_total{kind}` | `error` (AD-43), `csp` (AD-40). Counted also when the log's limit per minute is reached. Anyone can post there: a sudden rise is a question, not a proof |
| `process_*`, `nodejs_*` | memory, CPU, event loop delay, garbage collection, from the package |

- **Counted:** the same requests as the log's `request` lines, pages and `/api`; no files, `/healthz` or browser reports. A visitor who left before the answer is status `499` (`cancelled` in the log), so it is neither a success nor a failure.
- **Labels only from a list known beforehand.** `route` is the page's or the allowlist entry's pattern (`/notes/:id`), anything else `unmatched`; a made-up method is `OTHER`. Never a path, an address, a user, an id or an error's text: each new value stays in memory as a series of its own, and the port has no login.
- **A new counter with known label values starts every one at 0** (`failures.inc({ kind }, 0)`): a series that first appears at 1 is no increase for Prometheus, so the first failure would raise no alert.
- **Its own port, reached by no visitor:** not published by `docker-compose.yml`, never in nginx. Prometheus reads `<APP_NAME>:9091` over the Docker network the app shares with the API. By hand: `docker exec <APP_NAME> wget -qO- http://127.0.0.1:9091/metrics`.
- A wrong address, the app's own port, or a port that is taken stops the start with the key's name (AD-39's way): a typo must not leave them off unnoticed.
- **To add this app to the monitoring stack of a server** (it stands in the backend boilerplate, `deploy/observability/`): one file in `prometheus/targets/` with the target `<APP_NAME>:9091` and the label `service: <APP_NAME>`. The alerts for "down", "too many 5xx" and "slow" then hold for this app too. The logs need nothing: they are JSON already (AD-43).
- **The package is `@prometheus-io/client`**, Prometheus's own successor of `prom-client` (deprecated).
