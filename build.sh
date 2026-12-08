#!/usr/bin/env bash
# AD-18: builds the image <APP_NAME>:<package.json version>.
# The same file on every server: per-server values come from .env (see .env.example, "Docker deploy").
set -euo pipefail
cd "$(dirname "$0")"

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

echo "📦 Building $IMAGE ..."
docker compose build --build-arg VERSION="$VERSION" app

echo "🧹 Removing this project's dangling images..."
DANGLING=$(docker images -q -f dangling=true -f "label=project=$APP_NAME")
if [ -z "$DANGLING" ]; then
    echo "ℹ️  none"
# shellcheck disable=SC2086 # one id per word
elif ! docker rmi $DANGLING; then
    # Same version rebuilt: the old image still runs. Not an error; deploy.sh removes it once replaced.
    echo "ℹ️  some are still used by a container; ./deploy.sh removes them"
fi

echo "✅ Built $IMAGE. Deploy it with ./deploy.sh"
