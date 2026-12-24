# AD-18: the same file on every server. Per-server values (container name, port,
# network) live in .env and are read by docker-compose.yml, never written here.

# AD-36: a supported Node LTS, the same major in CI (.github/workflows/ci.yml) and package.json (engines, @types/node)
ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Production bundles: minified, no source maps
RUN NODE_ENV=production npm run build

FROM node:${NODE_VERSION}-alpine
# Runs as the fixed non-root UID 10001 (same as the API containers), never as node (uid 1000, often a real
# host account). /app stays root-owned, so the app can't change its own code. First, so the layer stays cached.
RUN addgroup -S -g 10001 app && adduser -S -D -H -u 10001 -G app app
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
# The server bundle leaves node_modules external, so the runtime still needs the production dependencies
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=builder /app/dist ./dist
# Set by build.sh from package.json; marks the image only
ARG VERSION=dev
LABEL version=$VERSION
USER 10001:10001
EXPOSE 3000
CMD ["node", "dist/server/server.js"]
