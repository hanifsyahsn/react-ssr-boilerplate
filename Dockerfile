# AD-18: the same file on every server. Per-server values (container name, port,
# network) live in .env and are read by docker-compose.yml, never written here.

# AD-36: a supported Node LTS, the same major in CI (.github/workflows/ci.yml) and package.json (engines, @types/node).
# One exact image, so a server builds on what CI has tested. `npm run audit:node` fails once a newer release fixes a
# security hole; how to move on: AD-36
ARG NODE_IMAGE=node:24.24.0-alpine3.25@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f

FROM ${NODE_IMAGE} AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Production bundles: minified; the source maps stay with the server and are never public (AD-43)
RUN NODE_ENV=production npm run build

FROM ${NODE_IMAGE}
# Runs as the fixed non-root UID 10001 (same as the API containers), never as node (uid 1000, often a real
# host account). /app stays root-owned, so the app can't change its own code. First, so the layer stays cached.
RUN addgroup -S -g 10001 app && adduser -S -D -H -u 10001 -G app app
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
# The server bundle leaves node_modules external, so the runtime still needs the production dependencies
# Alpine's security fixes since the base image was made (`npm run audit:image`, AD-38). In this step because it runs again
# for every version: package.json has changed.
# npm and yarn are only for building: gone afterwards, a break-in finds no tool to install more with
RUN apk upgrade --no-cache \
    && npm ci --omit=dev --no-audit --no-fund && npm cache clean --force \
    && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn* /opt/yarn-* /root/.npm
COPY --from=builder /app/dist ./dist
# Set by build.sh from package.json; marks the image only
ARG VERSION=dev
LABEL version=$VERSION
USER 10001:10001
EXPOSE 3000
# Shown by `docker ps` (healthy / unhealthy) and read by monitoring; Docker itself doesn't restart an unhealthy container
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD wget -q -T 3 -O /dev/null "http://127.0.0.1:${PORT:-3000}/healthz"
# With the flag a stack in the log names our own files (AD-43)
CMD ["node", "--enable-source-maps", "dist/server/server.js"]
