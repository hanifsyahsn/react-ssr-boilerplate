#!/usr/bin/env bash
# AD-18: replaces the running container with <APP_NAME>:<package.json version> (built by ./build.sh).
#   ./deploy.sh            deploys that version
#   ./deploy.sh rollback   blue-green only: back to the version that ran before
# The same file on every server: per-server values come from .env (see .env.example, "Docker deploy").
# Always a new container (recreate), never `docker compose restart`.
#
# DEPLOY_STRATEGY picks how:
# - recreate (default): stops the running container, then starts the new one: a few seconds without the app. A version
#   that doesn't come up is replaced by the one that ran before; the exit code is 1 all the same.
# - bluegreen: starts the new version next to the running one (<APP_NAME>_blue / <APP_NAME>_green), and nginx goes over
#   to it only once it answers. The old one finishes its requests and is stopped, not removed, for a rollback.
set -euo pipefail
cd "$(dirname "$0")"

STOP_TIMEOUT=30   # seconds between SIGTERM and SIGKILL; the app itself needs at most ~15
HEALTH_TIMEOUT=${HEALTH_TIMEOUT:-30} # seconds the new container gets to answer /healthz

fail() {
    echo "❌ $*" >&2
    exit 1
}

# setting KEY DEFAULT: from the environment (a CI job), else the last KEY=value line of .env, else DEFAULT. The line is read
# as compose reads it (quotes, a comment behind the value), never run.
setting() {
    local value="${!1:-}"
    if [ -z "${!1+set}" ] && [ -f .env ]; then
        value=$(sed -n "s/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}$1[[:space:]]*=//p" .env | tail -n 1 |
            sed 's/^[[:space:]]*\([^#[:space:]]\)/\1/' |
            sed -e 's/^"\([^"]*\)".*$/\1/' -e t -e "s/^'\([^']*\)'.*\$/\1/" -e t \
                -e 's/[[:space:]]\{1,\}#.*$//' -e 's/[[:space:]]*$//')
    fi
    printf '%s' "${value:-$2}"
}

if ! grep -qE '^COMPOSE_PROJECT_NAME=[^[:space:]]+' .env 2>/dev/null; then
    fail ".env needs COMPOSE_PROJECT_NAME (not the API's project name), see .env.example"
fi

VERSION=$(sed -n '/"version": *"/{s/.*"version": *"\([^"]*\)".*/\1/p;q;}' package.json) # the first one: top-level
if [ -z "$VERSION" ]; then
    fail "No \"version\" in package.json (AD-13: it tags the image)"
fi
export VERSION
IMAGE=$(docker compose config --images app) # <APP_NAME>:<VERSION>, resolved from .env
APP_NAME=${IMAGE%:*}

need_image() {
    docker image inspect "$IMAGE" >/dev/null 2>&1 || fail "Image $IMAGE not found. Run ./build.sh first."
}

# By the exact name (a plain filter also finds <name>_blue), and docker's answer read whole: with `| grep -q` docker can
# be cut off while it writes, which reads as "not running".
running() { [ -n "$(docker ps -q --filter "name=^$1\$" --filter status=running)" ]; }
exists() { [ -n "$(docker ps -aq --filter "name=^$1\$")" ]; }

# wait_healthy CONTAINER VERSION COMMAND...: until the command, which asks /healthz, prints "up" with that version
# (AD-13), so a container running another build never passes. No VERSION: any.
wait_healthy() {
    local container=$1 VERSION=$2 deadline last="" HEALTHY_META
    shift 2
    HEALTHY_META="\"meta\":{\"status\":\"up\",\"version\":\"$VERSION\"}"
    if [ -z "$VERSION" ]; then HEALTHY_META='"meta":{"status":"up"'; fi
    echo "🩺 Waiting for /healthz to report ${VERSION:-that it is up} (up to ${HEALTH_TIMEOUT}s)..."
    deadline=$((SECONDS + HEALTH_TIMEOUT)) # a deadline, not a try count: a slow probe can't stretch it
    while [ "$SECONDS" -lt "$deadline" ]; do
        last=$("$@" 2>/dev/null || true)
        if [[ "$last" == *"$HEALTHY_META"* ]]; then return 0; fi
        sleep 1
    done
    echo "❌ $container did not report ${VERSION:-that it is up} on /healthz within ${HEALTH_TIMEOUT}s. Last answer: ${last:-none}" >&2
    echo "Last log lines:" >&2
    docker logs --tail 30 "$container" >&2 || true
    return 1
}

uid_of() { docker exec "$1" id -u | sed 's/^/uid /'; }

compose() { docker compose --profile bluegreen "$@"; }
container_of() { printf '%s' "$APP_NAME${1#app}"; }
# Removes a container that is stopped
forget() {
    if exists "$(container_of "$1")" && ! running "$(container_of "$1")"; then compose rm -f "$1"; fi
}

# --- recreate ---

ask_inside() { docker exec "$APP_NAME" wget -q -T 2 -O- http://127.0.0.1:3000/healthz; }

# Starts the image of $VERSION
start() {
    if ! docker compose up -d --force-recreate --no-build app; then
        # Docker may need a moment to give the port free that the container before had
        echo "⏳ Once more in 3 s..." >&2
        sleep 3
        docker compose up -d --force-recreate --no-build app || return 1
    fi
    wait_healthy "$APP_NAME" "$VERSION" ask_inside
}

deploy_recreate() {
    local old_image="" old_id="" slot dangling
    for slot in "${APP_NAME}_blue" "${APP_NAME}_green"; do
        if running "$slot"; then
            fail "$slot is running, so nginx sends the visitors there and not to $APP_NAME. Set DEPLOY_STRATEGY=bluegreen, or point nginx at LOCAL_PORT and stop $slot first."
        fi
    done

    # What to go back to: only a container that works now and was made from these files
    if [[ "$(ask_inside 2>/dev/null || true)" == *'"status":"up"'* ]]; then
        old_image=$(docker inspect -f '{{.Config.Image}}' "$APP_NAME")
        old_id=$(docker inspect -f '{{.Image}}' "$APP_NAME")
        if [[ "$old_image" != "$APP_NAME":?* ]]; then old_image=""; fi
    fi

    echo "⏳ Stopping the running container: SIGTERM, SIGKILL after ${STOP_TIMEOUT}s..."
    docker compose stop --timeout "$STOP_TIMEOUT" app

    echo "🚀 Starting $IMAGE ..."
    if start; then
        echo "🎉 Deployed $IMAGE ($(uid_of "$APP_NAME"))"
        # Left from an earlier time with blue-green: a later rollback would take them for the version before
        for slot in app_blue app_green; do forget "$slot"; done
        # The image the old container ran, when the same version was rebuilt
        dangling=$(docker images -q -f dangling=true -f "label=project=$APP_NAME")
        # shellcheck disable=SC2086 # one id per word
        if [ -n "$dangling" ] && docker rmi $dangling >/dev/null 2>&1; then
            echo "🧹 Removed the replaced image"
        fi
        return 0
    fi

    if [ -z "$old_image" ]; then
        fail "$IMAGE is not deployed, and no working version ran before: the app is down"
    fi
    echo "↩️ Going back to $old_image ..." >&2
    docker tag "$old_id" "$old_image" # when the same version was rebuilt, the name is on the new image by now
    VERSION=${old_image##*:}
    if start; then
        fail "$IMAGE is not deployed. $old_image runs again."
    fi
    fail "$IMAGE is not deployed, and $old_image doesn't start any more either: the app is down. Was .env changed?"
}

# --- bluegreen ---
# A slot is a service in docker-compose.yml: app_blue, app_green, and app (the one of "recreate"), which serves until the
# first blue-green deploy. At most two of the three exist after a deploy: the one that serves and the one before it.

port_of() {
    case $1 in
        app) printf '%s' "$APP_PORT" ;;
        app_blue) printf '%s' "$BLUE_PORT" ;;
        app_green) printf '%s' "$GREEN_PORT" ;;
    esac
}
# On the port nginx is about to use, not inside the container
ask_port() { curl -fsS --noproxy '*' --max-time 2 "http://127.0.0.1:$1/healthz"; }

# Reads the settings and finds the slot that serves now (LIVE). Whatever doesn't fit stops here, before any change.
prepare_bluegreen() {
    local key ports nginx_dir site included
    APP_PORT=$(setting LOCAL_PORT 3000)
    BLUE_PORT=$(setting LOCAL_PORT_BLUE "")
    GREEN_PORT=$(setting LOCAL_PORT_GREEN "")
    UPSTREAM_FILE=$(setting NGINX_UPSTREAM_FILE "")
    DRAIN=$(setting DEPLOY_DRAIN_SECONDS 35)
    nginx_dir=$(setting NGINX_DIR /etc/nginx)

    for key in APP_PORT BLUE_PORT GREEN_PORT; do
        if ! [[ ${!key} =~ ^[1-9][0-9]{0,4}$ ]] || [ "${!key}" -gt 65535 ]; then
            fail "LOCAL_PORT, LOCAL_PORT_BLUE and LOCAL_PORT_GREEN must be ports, got '${!key}'"
        fi
    done
    # The port in nginx's file says which one serves, so each needs its own
    if [ "$BLUE_PORT" = "$GREEN_PORT" ] || [ "$APP_PORT" = "$BLUE_PORT" ] || [ "$APP_PORT" = "$GREEN_PORT" ]; then
        fail "LOCAL_PORT, LOCAL_PORT_BLUE and LOCAL_PORT_GREEN must be three different ports"
    fi
    [[ $DRAIN =~ ^[0-9]{1,4}$ ]] || fail "DEPLOY_DRAIN_SECONDS must be a whole number of seconds, got '$DRAIN'"
    [[ $UPSTREAM_FILE == /* ]] || fail "NGINX_UPSTREAM_FILE must be a full path, got '$UPSTREAM_FILE'"
    [ -f "$UPSTREAM_FILE" ] || fail "$UPSTREAM_FILE doesn't exist. Create it once, see .env.example"
    [ -w "$UPSTREAM_FILE" ] || fail "$(id -un) can't write $UPSTREAM_FILE: chown it to this user"
    command -v curl >/dev/null || fail "curl is needed on this server"
    # A site that still names a port itself would go on sending visitors to the container that is stopped at the end
    if site=$(grep -RlsE --exclude='*.bak*' "^[^#]*proxy_pass[^;#]*(127\.0\.0\.1|localhost):($APP_PORT|$BLUE_PORT|$GREEN_PORT)([^0-9]|\$)" "$nginx_dir"); then
        fail "$site still sends visitors to a port itself. Use proxy_pass http://<upstream>, see .env.example"
    fi
    # The file itself, not just its folder: other apps on this server have theirs there too
    included=$(printf '%s' "$UPSTREAM_FILE" | sed 's|.*/\([^/]*/[^/]*\)$|\1|; s/[^A-Za-z0-9_/-]/\\&/g')
    if ! grep -RqsE --exclude='*.bak*' "^[^#]*include[^;#]*$included[\"']?[[:space:]]*;" "$nginx_dir"; then
        fail "No file in $nginx_dir includes $UPSTREAM_FILE, so nginx wouldn't notice the change. See .env.example"
    fi

    # nginx's file is the only record of what serves: one of our own could say something else
    ports=$(sed -n 's/^[[:space:]]*server[[:space:]]\{1,\}127\.0\.0\.1:\([0-9]\{1,5\}\)[[:space:]]*;.*$/\1/p' "$UPSTREAM_FILE")
    case $ports in
        "$APP_PORT") LIVE=app ;;
        "$BLUE_PORT") LIVE=app_blue ;;
        "$GREEN_PORT") LIVE=app_green ;;
        *) fail "$UPSTREAM_FILE must hold one line, 'server 127.0.0.1:<port>;', with the port of LOCAL_PORT, LOCAL_PORT_BLUE or LOCAL_PORT_GREEN" ;;
    esac
}

# Only root may reload nginx. Asked now, so nothing stops halfway: a sudoers line (for a CI job) or the password, once.
need_sudo() {
    local answer
    if answer=$(sudo -n nginx -t 2>&1); then return 0; fi
    if grep -q '^nginx: ' <<<"$answer"; then fail "nginx's configuration has an error, mend that first:
$answer"; fi
    if [ -t 0 ]; then
        echo "🔑 nginx is reloaded as root, sudo asks for your password once."
        sudo -v || fail "sudo refused"
    fi
    sudo -n nginx -t || fail "nginx's configuration has an error, or sudo wants a password and there is no terminal (above). For the second: sudo visudo -f /etc/sudoers.d/$(id -un)-nginx
  $(id -un) ALL=(root) NOPASSWD: /usr/sbin/nginx -t, /usr/sbin/nginx -s reload"
}

# From now on nginx sends new requests to this slot; the ones it is busy with stay where they are.
# Called with `||`, where `set -e` doesn't stop at an error: each step says itself what happens when it fails. A file that
# couldn't be written would leave nginx on the old slot, which is stopped next.
switch_to() {
    local old new
    old=$(cat "$UPSTREAM_FILE") || return 1
    new="server 127.0.0.1:$(port_of "$1");"
    if printf '%s\n' "$new" >"$UPSTREAM_FILE" && [ "$(cat "$UPSTREAM_FILE")" = "$new" ] &&
        sudo -n nginx -t && sudo -n nginx -s reload; then
        echo "🔀 nginx sends new requests to $(container_of "$1")"
        return 0
    fi
    if [ "$(cat "$UPSTREAM_FILE")" != "$old" ]; then printf '%s\n' "$old" >"$UPSTREAM_FILE" || true; fi
    if [ "$(cat "$UPSTREAM_FILE")" = "$old" ]; then
        echo "❌ nginx didn't go over (above). $UPSTREAM_FILE is as it was." >&2
    else
        echo "❌ nginx didn't go over (above), and $UPSTREAM_FILE couldn't be put back. Write this into it before nginx reads it again: $old" >&2
    fi
    return 1
}

# The visitors never saw this slot. "remove": left there, a later rollback would take it for the version before.
give_up() {
    compose stop --timeout "$STOP_TIMEOUT" "$1" || true
    if [ "${2:-}" = remove ]; then compose rm -f "$1" || true; fi
    fail "$(container_of "$1") is stopped again. $(container_of "$LIVE") still serves, visitors noticed nothing."
}

# The slot that served until now: its last requests end by themselves, then it is stopped and kept for a rollback
retire() {
    if ! running "$(container_of "$1")"; then return 0; fi
    echo "⏳ $(container_of "$1") gets ${DRAIN}s for its last requests, then SIGTERM..."
    sleep "$DRAIN"
    compose stop --timeout "$STOP_TIMEOUT" "$1"
}

deploy_bluegreen() {
    local next=app_blue slot
    if [ "$LIVE" = app_blue ]; then next=app_green; fi
    need_sudo

    echo "🚀 Starting $IMAGE as $(container_of "$next"), next to $(container_of "$LIVE") ..."
    compose up -d --force-recreate --no-build "$next" || give_up "$next" remove
    wait_healthy "$(container_of "$next")" "$VERSION" ask_port "$(port_of "$next")" || give_up "$next" remove
    switch_to "$next" || give_up "$next" remove
    retire "$LIVE"
    # The third is two versions back
    for slot in app app_blue app_green; do
        if [ "$slot" != "$next" ] && [ "$slot" != "$LIVE" ]; then forget "$slot"; fi
    done
    echo "🎉 Deployed $IMAGE as $(container_of "$next") ($(uid_of "$(container_of "$next")"))"
}

rollback_bluegreen() {
    local back="" slot
    # The other one that exists has served before: one that never did was removed
    for slot in app app_blue app_green; do
        if [ "$slot" != "$LIVE" ] && exists "$(container_of "$slot")"; then back=$slot; fi
    done
    [ -n "$back" ] || fail "Nothing to go back to: $(container_of "$LIVE") is the only one here"
    need_sudo

    echo "↩️ Starting $(container_of "$back") again, next to $(container_of "$LIVE") ..."
    compose start "$back" || give_up "$back"
    wait_healthy "$(container_of "$back")" "" ask_port "$(port_of "$back")" || give_up "$back"
    switch_to "$back" || give_up "$back"
    retire "$LIVE"
    echo "🎉 $(docker inspect -f '{{.Config.Image}}' "$(container_of "$back")") serves again, as $(container_of "$back")"
}

case "$(setting DEPLOY_STRATEGY recreate) ${1:-deploy}" in
    "recreate deploy")
        need_image
        deploy_recreate
        ;;
    "bluegreen deploy")
        need_image
        prepare_bluegreen
        deploy_bluegreen
        ;;
    "bluegreen rollback")
        prepare_bluegreen
        rollback_bluegreen
        ;;
    "recreate rollback") fail "rollback needs DEPLOY_STRATEGY=bluegreen. Here: check out the version before and ./deploy.sh" ;;
    "recreate "* | "bluegreen "*) fail "Use ./deploy.sh or ./deploy.sh rollback" ;;
    *) fail "DEPLOY_STRATEGY must be recreate or bluegreen" ;;
esac
