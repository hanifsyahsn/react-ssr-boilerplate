#!/usr/bin/env bash
# AD-18: replaces the running container with <APP_NAME>:<package.json version> (built by ./build.sh).
# The same file on every server: per-server values come from .env (see .env.example, "Docker deploy").
# Always a new container (recreate), never `docker compose restart`.
set -euo pipefail
cd "$(dirname "$0")"

STOP_TIMEOUT=30   # seconds between SIGTERM and SIGKILL; the app itself needs at most ~5
HEALTH_TIMEOUT=30 # seconds the new container gets to answer /healthz

if ! grep -qE '^COMPOSE_PROJECT_NAME=[^[:space:]]+' .env 2>/dev/null; then
    echo "❌ .env needs COMPOSE_PROJECT_NAME (not the API's project name), see .env.example" >&2
    exit 1
fi

VERSION=$(sed -n '/"version": *"/{s/.*"version": *"\([^"]*\)".*/\1/p;q;}' package.json) # the first one: top-level
if [ -z "$VERSION" ]; then
    echo "❌ No \"version\" in package.json (AD-13: it tags the image)" >&2
    exit 1
fi
export VERSION
IMAGE=$(docker compose config --images app) # <APP_NAME>:<VERSION>, resolved from .env
APP_NAME=${IMAGE%:*}

if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    echo "❌ Image $IMAGE not found. Run ./build.sh first." >&2
    exit 1
fi

echo "⏳ Stopping the running container: SIGTERM, SIGKILL after ${STOP_TIMEOUT}s..."
docker compose stop --timeout "$STOP_TIMEOUT" app

echo "🚀 Starting $IMAGE ..."
docker compose up -d --force-recreate --no-build app

# /healthz must say "up" with the version just deployed (AD-13), so a container running another build never passes
HEALTHY_META="\"meta\":{\"status\":\"up\",\"version\":\"$VERSION\"}"
echo "🩺 Waiting for /healthz to report $VERSION (up to ${HEALTH_TIMEOUT}s)..."
DEADLINE=$((SECONDS + HEALTH_TIMEOUT)) # a deadline, not a try count: a slow probe can't stretch it
LAST=""
while [ "$SECONDS" -lt "$DEADLINE" ]; do
    LAST=$(docker exec "$APP_NAME" wget -q -T 2 -O- http://127.0.0.1:3000/healthz 2>/dev/null || true)
    if printf '%s' "$LAST" | grep -qF "$HEALTHY_META"; then
        echo "🎉 Deployed $IMAGE ($(docker exec "$APP_NAME" id -u | sed 's/^/uid /'))"
        # The image the old container ran, when the same version was rebuilt
        DANGLING=$(docker images -q -f dangling=true -f "label=project=$APP_NAME")
        # shellcheck disable=SC2086 # one id per word
        if [ -n "$DANGLING" ] && docker rmi $DANGLING >/dev/null 2>&1; then
            echo "🧹 Removed the replaced image"
        fi
        exit 0
    fi
    sleep 1
done

echo "❌ $APP_NAME did not report $VERSION on /healthz within ${HEALTH_TIMEOUT}s. Last answer: ${LAST:-none}" >&2
echo "Last log lines:" >&2
docker logs --tail 30 "$APP_NAME" >&2 || true
exit 1
