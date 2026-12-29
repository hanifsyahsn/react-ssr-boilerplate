#!/usr/bin/env bash
# AD-04: looks for passwords, keys and tokens in every commit, not only the newest: a secret that was deleted later is
# still public. Never prints what it finds, only where (the log of a public repo is public too).
# A hit: revoke the secret first, then see .claude/rules/ci.md.
set -euo pipefail
cd "$(dirname "$0")/.."

# gitleaks 8.30.1, by its digest: a tag can be moved to another image
IMAGE=ghcr.io/gitleaks/gitleaks@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f

if [ "$(git rev-parse --is-shallow-repository)" = true ]; then
    echo "❌ Only part of the history is here; fetch all of it (actions/checkout: fetch-depth: 0)" >&2
    exit 2
fi

# The files belong to another user than the one in the container; git refuses that unless told otherwise.
MSYS_NO_PATHCONV=1 docker run --rm --network none -v "$PWD:/repo:ro" \
    -e GIT_CONFIG_COUNT=1 -e GIT_CONFIG_KEY_0=safe.directory -e GIT_CONFIG_VALUE_0=/repo \
    "$IMAGE" git /repo --redact --no-banner --verbose
