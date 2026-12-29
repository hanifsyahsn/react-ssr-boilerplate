#!/usr/bin/env bash
# AD-04: looks for passwords, keys and tokens in every commit, not only the newest: a secret that was deleted later is
# still public. Never prints what it finds, only where (the log of a public repo is public too).
# A hit: revoke the secret first, then the fingerprint goes into .gitleaksignore if it stays in the history (AD-04).
set -euo pipefail
cd "$(dirname "$0")/.."

# gitleaks 8.30.1, by its digest: a tag can be moved to another image
IMAGE=ghcr.io/gitleaks/gitleaks@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f

if [ "$(git rev-parse --is-shallow-repository)" = true ]; then
    echo "❌ Only part of the history is here; fetch all of it (actions/checkout: fetch-depth: 0)" >&2
    exit 2
fi

# Docker on Windows needs the folder's Windows name: Git Bash's /tmp is an empty folder to it.
FOLDER=$(pwd -W 2>/dev/null || pwd)
# The files belong to another user than the one in the container; git refuses that unless told otherwise.
STATUS=0
OUTPUT=$(MSYS_NO_PATHCONV=1 docker run --rm --network none -v "$FOLDER:/repo:ro" \
    -e GIT_CONFIG_COUNT=1 -e GIT_CONFIG_KEY_0=safe.directory -e GIT_CONFIG_VALUE_0=/repo \
    "$IMAGE" git /repo --redact --no-banner --no-color --verbose 2>&1) || STATUS=$?
printf '%s\n' "$OUTPUT"
[ "$STATUS" -eq 0 ] || exit "$STATUS"
# gitleaks also says "no leaks found" when it could not read the history at all.
if ! grep -qE '\b[1-9][0-9]* commits scanned' <<<"$OUTPUT"; then
    echo "❌ Not one commit was read, so nothing was checked" >&2
    exit 2
fi
