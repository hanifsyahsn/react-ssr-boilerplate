---
paths:
  - "Dockerfile"
  - "docker-compose.yml"
  - ".dockerignore"
  - "*.sh"
  - ".env.example"
  - ".gitattributes"
  - "src/server/server.tsx"
  - "src/server/startupEnv.ts"
  - "src/server/shutdown.ts"
  - "src/server/healthz.ts"
---
# Docker deploy (AD-18, AD-15)

**One set of files for every server, committed:** `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `build.sh`, `deploy.sh`. Every per-server value lives in that server's `.env` (keys in `.env.example`, "Docker deploy"): `APP_NAME` (container, image and image-label name), `COMPOSE_PROJECT_NAME`, `LOCAL_PORT`, `DOCKER_NETWORK`. Never edit these files on a server. Why (owner, 2026-12-08): the older repos keep per-server, gitignored copies edited with `sed`, and a dev `Dockerfile` pasted into prod carried the dev `LABEL`, so prod `build.sh` never cleaned its dangling images. The Dockerfile has no `LABEL project`: the image gets it from compose `build.labels`.

**Use:** `./build.sh && ./deploy.sh`. The image tag is the `package.json` version (AD-13). A version that doesn't come up is replaced by the one before, by itself (below). Rollback of one that came up but has a fault = check out the previous version and `./deploy.sh` (its image is still there; only dangling images are removed).
- `build.sh`: checks `.env` has `COMPOSE_PROJECT_NAME` (it must differ from the API's: both have a service `app`, so a shared project name makes a web deploy recreate the API), builds with `--build-arg VERSION`, removes this project's dangling images by label. An image a container still uses is skipped, not an error (same version rebuilt while running).
- `deploy.sh`: refuses when the image isn't built; `docker compose stop --timeout 30` (SIGTERM, SIGKILL after 30 s), `up -d --force-recreate --no-build` (always a new container, never `restart`), then waits until `/healthz` inside the container reports **the version being deployed** (`HEALTHY_META`, the exact `"meta":{"status":"up","version":"<version>"}` text; `healthz.test.ts` reads that line from `deploy.sh` and checks the app answers it), until a 30 s deadline (`wget -T 2` per probe, so a container that accepts but never answers can't stretch it; `wget` comes with the alpine image), and fails with the last answer and the last 30 log lines otherwise. Then removes the image the old container ran.
- **The new version doesn't come up (since 1.0.64):** `deploy.sh` starts the image that ran before and waits for it the same way, also when the same version was rebuilt (the name goes back to the old image). The exit code is 1 all the same. Only a container that answered `/healthz` before the deploy, made from these files, is gone back to; else it says the app is down. The site is away for up to 30 s plus a start. **It can't undo `.env`:** both versions read the same file, so a wrong value there stops the old one too; the next line stays true. `HEALTH_TIMEOUT=60 ./deploy.sh` for a slow server.
- Both scripts refuse a `package.json` without `"version"`. Missing `APP_NAME` / `DOCKER_NETWORK` fails in compose with the message from `${VAR:?...}`.

**Before a deploy, check the server's `.env` (AD-39):** without `API_BASE_URL`, or with `MOCK_AUTH=true` but not `ALLOW_MOCK_AUTH_IN_PRODUCTION=true`, the new container exits at once and restarts in a loop, and `deploy.sh` has already stopped the old one. It fails after its 30 s wait, can't go back to the old version either (same `.env`) and prints the `[server] refusing to start: …` lines, which name the key. Fix `.env`, run `./deploy.sh` again. A server for real users never gets the second flag; mind it when copying a dev server's `.env`. The same goes for `CSP_REPORT_ONLY=true` (AD-40): the server starts, but its pages block nothing; the start-up log says so.

**Dockerfile:** one exact Node image, its major = CI's (`ARG NODE_IMAGE`, AD-36 in `build.md`), `npm ci` from the committed lockfile, `npm run build` in the builder; runtime `apk upgrade` (Alpine's security fixes, `build.md`) and `npm ci --omit=dev` (the server bundle leaves `node_modules` external), only `dist/` copied. Runs as `USER 10001:10001` (`addgroup -S -g 10001 app && adduser -S -D -H -u 10001 -G app app`), never `node` (uid 1000, often a real host account); `/app` stays root-owned, so the app can't change its code. No host mounts; a repo that adds one must `chown 10001:10001` the file first. `public/` is part of the client build (`icons.md`), so it needs no `COPY` of its own. A repo with `BASE_PATH` (AD-19) passes it as a build arg.

**`HEALTHCHECK`** (since 1.0.45): Docker asks `/healthz` every 30 s, so `docker ps` says `healthy` or `unhealthy` and monitoring can read it. It only shows: neither Docker nor compose restarts an unhealthy container. `deploy.sh` doesn't wait for it, it asks itself and checks the version.

**Compose:** port `127.0.0.1:${LOCAL_PORT}:3000` only (the metrics' port stays inside the Docker network, `metrics.md`): the host nginx is the one public entry (`proxy_pass http://127.0.0.1:<LOCAL_PORT>`). The server keeps an idle connection for 65 s, longer than nginx (60 s), so nginx never sends a request on one that just closed (since 1.0.63). A direct `<server IP>:<port>` hit would skip TLS, headers and limits and reach the API from the trusted Docker gateway with a self-set `X-Forwarded-For`. External network `DOCKER_NETWORK` shared with the API container; its subnet is the API's `TRUSTED_PROXIES`. `stop_grace_period: 30s`, `restart: unless-stopped`, json-file logs capped at 15 × 50 MB.

**Locked down** (since 1.0.57), against whoever breaks into the app: `read_only: true` (no file can be written, not even in `/tmp`), `cap_drop: ALL`, `no-new-privileges`, at most 200 processes and threads, and no npm, yarn or corepack in the image. `check:image` tries each in the running container.
- **An app that must write a file** (an upload it keeps for a moment) gets `tmpfs: ["/tmp:size=64m,uid=10001,gid=10001,noexec,nosuid,nodev"]` in its compose file, or a volume for that one folder that belongs to `10001:10001`; never `read_only: false`. Without it the write fails with `EROFS`.
- **`docker exec <app> npm ...` no longer works**; nothing here needs it.
- No memory limit: the right one differs per app and server. Too low ends the app in the middle of the day, so set `mem_limit` only after watching `process_resident_memory_bytes` (`metrics.md`) for a while.

**Line endings:** `.gitattributes` keeps `*.sh`, `Dockerfile`, `.dockerignore` and compose files LF (a CRLF shebang breaks `./build.sh`). Scripts are committed executable (`git add --chmod=+x`).

**`.dockerignore`:** patterns are anchored at the context root, so anything that must stay out in every folder starts with `**/`: `**/.env`, `**/.env.*` (compose passes `.env` at run time), `**/*.pem`, `**/*.key`, `**/*.bak*`; `.git`, `.claude`, `.agent`, `docs/`, `*.md`, the deploy files.

**`GET /healthz` (`healthz.ts`):** the first route in `createApp` (after the header-only AD-27 middleware), 200 `application/vnd.api+json`, the Go backend's `/healthz` shape: `{"jsonapi":{"version":"1.1"},"meta":{"status":"up","version":"<package.json version>"},"links":{"self":"/healthz"}}` (compact, this key order: `deploy.sh` greps it), `Cache-Control: no-store`, no backend call, no session, no redirect. It says only that the Node process answers and which build it runs (AD-13), so after a deploy `curl -s https://<domain>/healthz` shows the live version. Use it for monitors and the deploy check, never an nginx `location = /healthz { return 200 }` stub, which says OK while the container is down.

**Graceful shutdown (`shutdown.ts`, AD-15):** `server.tsx` wires SIGTERM / SIGINT to `createShutdown(server)`. Node as PID 1 ignores SIGTERM unless handled, so without it every deploy waits 30 s and gets killed. It stops accepting, closes idle keep-alive connections (again every 100 ms: `server.close()` only closes the ones idle at that moment, so a request that finishes later would hold the exit), lets requests in flight finish and exits 0; after 15 s (5 until 1.0.63) it cuts what is still open (a stream never ends on its own) and exits 0, once. A second signal is ignored. Why 15: a report or an upload often needs more than 5; the longer it waits, the longer new visitors get no answer, and Docker kills at 30. Measured in Docker: stop ~1.5 s when idle, so an ordinary deploy is as short as before.

**Checked on every push** (`npm run check:image`, `ci.md`): build, deploy, a second deploy, two versions that don't start (new, and the same one rebuilt), uid, `/app` not writable, locked down, the port, the login page with its files, nothing in the image that doesn't belong there, a clean stop. After a change to these files run it here first.

**Checked on 2026-12-08 with Docker Desktop:** build, first deploy, uid 10001, `/app` not writable, port on `127.0.0.1` only, `/healthz` 200, same-version rebuild while running + redeploy (old image removed after), missing `.env` keys / unbuilt version refused. **2026-12-09 (version in `/healthz`):** build + deploy of 1.0.2 passed with `/healthz` reporting 1.0.2; an image tagged 1.0.3 that ran 1.0.2 was refused after 30 s with the last answer shown.

**Moving an older repo to these files:** keep its current container name as `APP_NAME` and its old compose project (the folder name, unless set) as `COMPOSE_PROJECT_NAME`, or `up` fails on the existing container's name. Back up its gitignored copies first (runbook), then delete them, un-ignore the files and pull. The server steps (nginx, network, verify) stay in the owner's deploy runbook.
