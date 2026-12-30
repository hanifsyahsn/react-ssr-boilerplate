#!/usr/bin/env bash
# A new repo made from this one works from its first minute: its packages install, every check passes, it builds, and
# its first commit has nothing in it that looks like a secret.
# Made in a folder of its own that is removed afterwards, also with changes here that are not committed yet.
set -euo pipefail
cd "$(dirname "$0")/.."

FOLDER=$(mktemp -d)
trap 'rm -rf "$FOLDER"' EXIT

node scripts/new-repo.js "$FOLDER/check-app" --title "Check App" --description "Who is away & when" --as-is
cd "$FOLDER/check-app"
npm ci --prefer-offline --no-audit --no-fund
npm run check
NODE_ENV=production npm run build
node scripts/check-size.js
git -c user.name=check -c user.email=check@example.com -c commit.gpgsign=false commit --quiet --message "First commit"
npm run check:secrets
