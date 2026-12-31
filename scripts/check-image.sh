#!/usr/bin/env bash
# AD-04 / AD-18: builds and deploys the image with the real build.sh and deploy.sh, on the mock backend, and checks what
# only a running container shows. So a broken Dockerfile stops here and not on a server.
# Works on a copy of the files git tracks (never this folder's .env) and removes everything it made.
set -euo pipefail
cd "$(dirname "$0")/.."

# Compose prefers these over .env: one left in the shell would rebuild and replace the container it names.
unset APP_NAME COMPOSE_PROJECT_NAME LOCAL_PORT LOCAL_PORT_BLUE LOCAL_PORT_GREEN DEPLOY_STRATEGY DEPLOY_DRAIN_SECONDS NGINX_UPSTREAM_FILE NGINX_DIR HEALTH_TIMEOUT DOCKER_NETWORK COMPOSE_FILE COMPOSE_PROFILES COMPOSE_ENV_FILES

PORT=${CHECK_IMAGE_PORT:-3987}
NAME="image-check-$$"
COPY=$(mktemp -d)

cleanup() {
    status=$?
    if [ "$status" -ne 0 ]; then docker logs --tail 30 "$NAME" 2>&1 || true; fi
    rm -f "$COPY/visiting" # ends the visitors of check-blue-green.sh
    docker rm -f "$NAME" "${NAME}_blue" "${NAME}_green" >/dev/null 2>&1 || true
    docker images -q "$NAME" | sort -u | xargs -r docker rmi -f >/dev/null 2>&1 || true
    docker network rm "$NAME" >/dev/null 2>&1 || true
    rm -rf "$COPY"
    exit "$status"
}
trap cleanup EXIT

ok() { echo "✅ $1"; }
fail() {
    echo "❌ $1" >&2
    exit 1
}

git ls-files -z | while IFS= read -r -d '' file; do
    if [ -f "$file" ]; then printf '%s\0' "$file"; fi # one that was just deleted is still in git's list
done | tar --null -T - -cf - | tar -xf - -C "$COPY"
cd "$COPY"
cat >.env <<EOF
APP_NAME=$NAME
COMPOSE_PROJECT_NAME=$NAME
LOCAL_PORT=$PORT
DOCKER_NETWORK=$NAME
API_BASE_URL=http://localhost:9
MOCK_AUTH=true
ALLOW_MOCK_AUTH_IN_PRODUCTION=true
METRICS_ADDRESS=:9091
EOF
docker network create "$NAME" >/dev/null

bash ./build.sh
bash ./deploy.sh # passes only when /healthz reports this version
ok "build.sh and deploy.sh"

FIRST=$(docker inspect -f '{{.Id}}' "$NAME")
bash ./deploy.sh
[ "$FIRST" != "$(docker inspect -f '{{.Id}}' "$NAME")" ] || fail "a second deploy kept the old container"
ok "a second deploy replaces the container"

GOOD=$(docker inspect -f '{{.Image}}' "$NAME")
VERSION=$(docker inspect -f '{{.Config.Image}}' "$NAME" | sed 's/.*://')
printf 'FROM %s\nCMD ["node", "-e", "process.exit(1)"]\n' "$NAME:$VERSION" | docker build -q -t "$NAME:0.0.0-broken" - >/dev/null
cp package.json package.json.good
goes_back() { # $1: what was deployed
    if HEALTH_TIMEOUT=15 bash ./deploy.sh; then fail "$1 that doesn't start counts as deployed"; fi
    [ "$(docker inspect -f '{{.Image}} {{.Config.Image}}' "$NAME")" = "$GOOD $NAME:$VERSION" ] || fail "after $1 that doesn't start, the old one isn't back"
    curl -fsS "http://127.0.0.1:$PORT/healthz" | grep -qF "\"version\":\"$VERSION\"" || fail "after $1 that doesn't start, the site is down"
}
sed "s/\"version\": \"$VERSION\"/\"version\": \"0.0.0-broken\"/" package.json.good >package.json
goes_back "a new version"
mv package.json.good package.json
docker tag "$NAME:0.0.0-broken" "$NAME:$VERSION"
goes_back "the same version, rebuilt,"
ok "a version that doesn't start gives way to the one before"

. ./scripts/check-blue-green.sh

[ "$(docker exec "$NAME" id -u)" = 10001 ] || fail "the app doesn't run as user 10001"
for folder in /app /app/dist /app/dist/client /app/dist/server; do # one by one: a refusal of one must not hide the other
    if docker exec "$NAME" sh -c "touch $folder/x" 2>/dev/null; then fail "the app can change its own files in $folder"; fi
done
ok "runs as user 10001, which can't change the app's files"

for folder in /tmp /dev/shm /home; do
    # /dev/shm is memory of its own that Docker always adds; nothing in it may run
    # The copy keeps its name: busybox goes by it, and under another one it would never run anywhere
    if docker exec "$NAME" sh -c "cp /bin/busybox $folder/ && $folder/busybox true; tried=\$?; rm -f $folder/busybox; exit \$tried" 2>/dev/null; then fail "a program can be put into $folder and run"; fi
done
docker exec "$NAME" grep -qE '^[^ ]+ / [^ ]+ ro[, ]' /proc/mounts || fail "the container's files are not read-only"
RIGHTS=$(docker exec "$NAME" grep -E '^(CapPrm|CapEff|CapBnd|NoNewPrivs):' /proc/1/status | tr -d '\t' | xargs)
[ "$RIGHTS" = "CapPrm:0000000000000000 CapEff:0000000000000000 CapBnd:0000000000000000 NoNewPrivs:1" ] || fail "the app has rights it doesn't need: $RIGHTS"
# Where the kernel keeps it depends on the machine: cgroup v2, or v1
[ "$(docker exec "$NAME" sh -c 'cat /sys/fs/cgroup/pids.max 2>/dev/null || cat /sys/fs/cgroup/pids/pids.max')" = 200 ] || fail "nothing limits how many processes it can start"
FOUND=$(docker exec "$NAME" sh -c 'for tool in npm npx yarn corepack; do command -v $tool; done; ls -d /usr/local/lib/node_modules/* /opt/yarn* 2>/dev/null' || true)
[ -z "$FOUND" ] || fail "tools to install packages in the image: $FOUND"
ok "nothing can be written or installed in it, and it has no rights beyond its own"

LEFT=$(docker exec "$NAME" sh -c 'cd /app && find . -path ./node_modules -prune -o \( -name ".env*" -o -name "*.pem" -o -name "*.key" -o -name "*.ts" -o -name "*.tsx" \) -print')
[ -z "$LEFT" ] || fail "in the image, but doesn't belong there: $LEFT"
MAPS=$(docker exec "$NAME" sh -c 'cd /app/dist && find client -name "*.map"; grep -rl "\"sourcesContent\"" . || true')
[ -z "$MAPS" ] || fail "a source map is public or holds source code: $MAPS"
ok "no settings, keys or source code in the image, and no source map among the public files"

TOOLS=$(docker exec "$NAME" sh -c 'cd /app/node_modules && ls -d webpack typescript tailwindcss postcss @babel 2>/dev/null' | xargs || true)
[ -z "$TOOLS" ] || fail "build tools in the image: $TOOLS"
ok "only the packages the app runs on: $(docker exec "$NAME" sh -c "du -sh /app/node_modules" | cut -f1)"

[ -n "$(docker port "$NAME")" ] || fail "no port is published"
if grep -vq -- '-> 127\.0\.0\.1:' <<<"$(docker port "$NAME")"; then fail "the port is open to other machines: $(docker port "$NAME")"; fi
ok "the port is published on 127.0.0.1 only"

SITE="http://127.0.0.1:$PORT"
PAGE=$(curl -fsS "$SITE/auth/login")
grep -q 'demo@example.com' <<<"$PAGE" || fail "the login page isn't rendered on the server"
FILES=$(grep -oE '/_app/[A-Za-z0-9._-]+\.(js|css)' <<<"$PAGE" | sort -u || true)
[ "$(wc -l <<<"$FILES")" -ge 3 ] || fail "the login page names too few files: $FILES"
for file in $FILES /favicon.ico /manifest.webmanifest /sw.js; do
    curl -fsS -o answer "$SITE$file" || fail "$file is missing in the image"
done
ok "the login page, and every script and stylesheet it names"

BUNDLE=$(grep -oE '/_app/bundle\.[A-Za-z0-9]+\.js' <<<"$PAGE" | head -1)
curl -fsS -H 'Content-Type: application/json' -d "{\"message\":\"check image\",\"stack\":\"at f ($SITE$BUNDLE:1:5000)\"}" "$SITE/client-errors"
LINE=$(docker logs "$NAME" 2>&1 | grep 'check image' || true)
grep -qE 'at f \(src/[^ ]+:[0-9]+:[0-9]+\)' <<<"$LINE" || fail "a browser's error isn't logged with our own file and line: $LINE"
ok "an error in a browser is logged with our own file and line"

METRICS=$(docker run --rm --network "$NAME" --entrypoint wget "$(docker inspect -f '{{.Image}}' "$NAME")" -T 5 -qO- "http://$NAME:9091/metrics")
grep -q '^http_requests_total{method="GET",route="/auth/login",status="200"} ' <<<"$METRICS" || fail "the metrics don't count the login page"
PORTS=$(docker port "$NAME")
if grep -q '^9091/' <<<"$PORTS"; then fail "the metrics' port is published"; fi
PUBLIC=$(curl -sS "$SITE/metrics")
if grep -q http_requests_total <<<"$PUBLIC"; then fail "the metrics are on the port visitors reach"; fi
ok "the metrics, for other containers on its network only"

for _ in $(seq 1 45); do # Docker asks for the first time after 30 s
    HEALTH=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}no HEALTHCHECK{{end}}' "$NAME")
    [ "$HEALTH" = starting ] || break
    sleep 1
done
[ "$HEALTH" = healthy ] || fail "Docker says about the container: $HEALTH"
ok "Docker sees that it is healthy"

docker stop --time 20 "$NAME" >/dev/null
CODE=$(docker inspect -f '{{.State.ExitCode}}' "$NAME")
[ "$CODE" = 0 ] || fail "stopping the app ended with code $CODE (137: it had to be killed)"
ok "stops by itself when asked to"
