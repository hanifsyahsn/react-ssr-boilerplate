#!/usr/bin/env bash
# The second half of check-image.sh, which reads it in: DEPLOY_STRATEGY=bluegreen (AD-18) with real containers. Only nginx
# is a stand-in: `sudo nginx -s reload` takes over the port in the upstream file, and from then on "visitors" go there.
# shellcheck shell=bash disable=SC2153 # COPY, NAME, PORT, VERSION, ok, fail: from check-image.sh

# Everything below writes into the folder it stands in: only ever the copy, never a real project with its .env.
[ -n "${COPY:-}" ] && [ "$(pwd -P)" = "$(cd "$COPY" && pwd -P)" ] || {
    echo "❌ Run npm run check:image, which starts this in a copy of the project" >&2
    exit 1
}

BLUE=$((PORT + 1))
GREEN=$((PORT + 2))
NGINX="$COPY/nginx"
UPSTREAM="$NGINX/upstreams/app.conf"
mkdir -p "$NGINX/upstreams" "$NGINX/bin"
echo "server 127.0.0.1:$PORT;" >"$UPSTREAM"
echo "upstream app { include $UPSTREAM; }" >"$NGINX/site.conf"
echo "upstream other { include $NGINX/upstreams/other.conf; }" >"$NGINX/other-app.conf"
echo "$PORT" >"$NGINX/loaded"
cat >"$NGINX/bin/sudo" <<STAND_IN
#!/usr/bin/env bash
if [ "\$*" = "-n nginx -t" ]; then
    if [ -f "$NGINX/locks" ]; then chmod a-w "$UPSTREAM"; fi
    # "refuses" holds the text nginx doesn't like
    if [ -f "$NGINX/refuses" ] && grep -qFf "$NGINX/refuses" "$UPSTREAM"; then echo "nginx: a made-up error"; exit 1; fi
elif [ "\$*" = "-n nginx -s reload" ]; then
    if [ -f "$NGINX/no-reload" ]; then exit 1; fi
    sed 's/.*:\([0-9]*\);/\1/' "$UPSTREAM" >"$NGINX/loaded.new"
    mv "$NGINX/loaded.new" "$NGINX/loaded"
else
    exit 1
fi
STAND_IN
chmod +x "$NGINX/bin/sudo"
cp .env .env.recreate
cat >>.env <<SETTINGS
DEPLOY_STRATEGY=bluegreen
LOCAL_PORT_BLUE=$BLUE # a comment, as compose allows it
export LOCAL_PORT_GREEN='$GREEN'
NGINX_UPSTREAM_FILE="$UPSTREAM"
DEPLOY_DRAIN_SECONDS=2
SETTINGS

deploy() { PATH="$NGINX/bin:$PATH" NGINX_DIR="$NGINX" HEALTH_TIMEOUT=${CHECK_HEALTH_TIMEOUT:-15} bash ./deploy.sh "$@"; }
state() {
    local found
    if found=$(docker inspect -f '{{.State.Status}}' "$NAME$1" 2>/dev/null); then echo "$found"; else echo gone; fi
}
states() { echo "app $(state ""), blue $(state _blue), green $(state _green)"; }
expect_states() { [ "$(states)" = "$1" ] || fail "$2: $(states), not $1"; }
# serves SLOT PORT: nginx was told so, and it answers
serves() {
    if [ "$(cat "$NGINX/loaded")" != "$2" ] || [ "$(cat "$UPSTREAM")" != "server 127.0.0.1:$2;" ]; then
        fail "nginx doesn't send visitors to $NAME$1"
    fi
    curl -fsS "http://127.0.0.1:$2/healthz" | grep -qF "\"version\":\"$VERSION\"" || fail "$NAME$1 doesn't answer"
}
everything() { # what a refusal must leave as it is
    docker ps -a --no-trunc --filter "name=$NAME" --format '{{.ID}} {{.State}}'
    cat "$UPSTREAM"
}
refused() { # $1: why it must be, $2: text of the message, the rest: arguments
    local why=$1 text=$2 before
    shift 2
    before=$(everything)
    if deploy "$@" >answer 2>&1; then fail "deploy.sh goes on although $why"; fi
    grep -qF "$text" answer || fail "deploy.sh doesn't say that $why: $(cat answer)"
    [ "$before" = "$(everything)" ] || fail "deploy.sh changed something although $why"
}

refused "there is nothing to go back to" "Nothing to go back to" rollback
LOCAL_PORT_GREEN=$BLUE refused "two slots have one port" "three different ports"
cp .env .env.good
sed '/^LOCAL_PORT_BLUE/d' .env.good >.env
refused "a slot has no port" "must be ports"
mv .env.good .env
NGINX_UPSTREAM_FILE=$NGINX/none.conf refused "nginx's file is missing" "doesn't exist"
DEPLOY_STRATEGY=canary refused "the strategy is unknown" "must be recreate or bluegreen"
echo "server 127.0.0.1:1;" >"$UPSTREAM"
refused "nginx's file names a port of nobody" "must hold one line"
echo "server 127.0.0.1:$PORT;" >"$UPSTREAM"
echo "proxy_pass http://127.0.0.1:$PORT;" >"$NGINX/old-site.conf"
refused "a site still names the port itself" "old-site.conf"
mv "$NGINX/old-site.conf" "$NGINX/old-site.conf.bak-1" # a copy kept from before is no site
mv "$NGINX/site.conf" "$NGINX/site.conf.bak-1"
refused "no site reads nginx's file" "wouldn't notice"
mv "$NGINX/site.conf.bak-1" "$NGINX/site.conf"
echo "$PORT" >"$NGINX/refuses"
refused "nginx has an error already" "mend that first"
rm "$NGINX/refuses"
ok "blue-green: whatever isn't set up right is refused before anything changes"

visitors() { # one request after the other, until "visiting" is gone
    while [ -f visiting ]; do
        if curl -fsS -o /dev/null --max-time 5 "http://127.0.0.1:$(cat "$NGINX/loaded")/auth/login" 2>>missed; then echo x >>served; fi
    done
}
touch visiting served missed
visitors &
VISITORS=$!

deploy
serves _blue "$BLUE"
expect_states "app exited, blue running, green gone" "after the first one"
FOUND=$(docker run --rm --network "$NAME" --entrypoint wget "$NAME:$VERSION" -T 5 -qO- "http://$NAME:9091/metrics" || true)
grep -q '^http_requests_total' <<<"$FOUND" || fail "the metrics are no longer found under the app's name"
deploy rollback
serves "" "$PORT"
expect_states "app running, blue exited, green gone" "back to the one before blue-green"
deploy rollback
serves _blue "$BLUE"
expect_states "app exited, blue running, green gone" "forward again"
deploy
serves _green "$GREEN"
expect_states "app gone, blue exited, green running" "after the next one"
echo ":$BLUE;" >"$NGINX/refuses"
if deploy rollback; then fail "a rollback nginx refuses counts as done"; fi
rm "$NGINX/refuses"
serves _green "$GREEN"
expect_states "app gone, blue exited, green running" "after a rollback that failed"
deploy rollback
serves _blue "$BLUE"
expect_states "app gone, blue running, green exited" "after going back"
ok "blue-green: the two take turns, and rollback goes back"

not_deployed() { # $1: what was deployed
    if deploy; then fail "$1 counts as deployed"; fi
    serves _blue "$BLUE"
    expect_states "app gone, blue running, green gone" "after $1"
}
cp package.json package.json.good
sed "s/\"version\": \"$VERSION\"/\"version\": \"0.0.0-broken\"/" package.json.good >package.json
not_deployed "a version that doesn't start"
mv package.json.good package.json
cp .env .env.good
sed '/^ALLOW_MOCK_AUTH_IN_PRODUCTION/d' .env.good >.env
not_deployed "a wrong .env"
mv .env.good .env
echo ":$GREEN;" >"$NGINX/refuses"
not_deployed "a change nginx refuses"
rm "$NGINX/refuses"
touch "$NGINX/no-reload"
not_deployed "a reload that fails"
rm "$NGINX/no-reload"
touch "$NGINX/locks"
not_deployed "a change that can't be written"
rm "$NGINX/locks"
chmod u+w "$UPSTREAM"
refused "the version before was replaced by one that never served" "Nothing to go back to" rollback
DEPLOY_STRATEGY=recreate refused "nginx sends the visitors to a slot" "nginx sends the visitors there"
ok "blue-green: a version or an .env that doesn't work never reaches a visitor"

rm visiting
wait "$VISITORS"
[ ! -s missed ] || fail "visitors got no answer: $(sort missed | uniq -c)"
[ "$(wc -l <served)" -gt 50 ] || fail "too few visitors to say anything: $(wc -l <served)"
ok "blue-green: $(wc -l <served | xargs) requests during all of this, every one answered"

# Back to one container, for the rest of check-image.sh
docker stop "${NAME}_blue" >/dev/null
mv .env.recreate .env
bash ./deploy.sh
expect_states "app running, blue gone, green gone" "after going back to DEPLOY_STRATEGY=recreate"
