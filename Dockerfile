# ── Stage 1: frontend build ───────────────────────────────────────────────────
# Digest-pinned image for reproducible builds.
# To update: change both the tag AND the digest (ops/scan.sh reports CVEs).
FROM node:24-alpine@sha256:da569d43a16b0fb87cfd57abdbf55e8bf7175a19683ebca4328bbddb68061a4c AS frontend
WORKDIR /build/frontend
COPY frontend/package*.json ./
# No dependency script runs during installation (esbuild works without its own)
RUN npm ci --ignore-scripts
COPY frontend/ ./
RUN npm run build

# ── Stage 2: backend dependencies ────────────────────────────────────────────
# sharp 0.33+ uses pre-built binaries: no toolchain required.
# pg (node-postgres) is pure JS: no compilation needed.
FROM node:24-alpine@sha256:da569d43a16b0fb87cfd57abdbf55e8bf7175a19683ebca4328bbddb68061a4c AS deps
WORKDIR /app
COPY backend/package*.json ./
RUN npm ci --omit=dev --ignore-scripts

# ── Stage 3: minimal runtime ──────────────────────────────────────────────────
FROM node:24-alpine@sha256:da569d43a16b0fb87cfd57abdbf55e8bf7175a19683ebca4328bbddb68061a4c AS runtime

# Build metadata (injected by docker compose or ops/update.sh)
# docker compose build --build-arg BUILD_DATE=2026-11-29 --build-arg BUILD_COMMIT=abc1234
# Empty: the application shows the version of backend/package.json
ARG BUILD_VERSION=
ARG BUILD_DATE=unknown
ARG BUILD_COMMIT=unknown
ENV BUILD_VERSION=${BUILD_VERSION} \
    BUILD_DATE=${BUILD_DATE} \
    BUILD_COMMIT=${BUILD_COMMIT}

# Package managers are not needed at runtime: removing them drops their CVEs
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
           /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*

# Alpine fixes published after the base image (busybox, openssl…): the shipped
# image gets them at each build, without waiting for a new Node image.
# openssl: reads uploaded PFX files and creates the self-signed certificate
# Not pinned on purpose: each build takes the latest Alpine security fixes
# hadolint ignore=DL3018
RUN apk upgrade --no-cache && apk add --no-cache openssl

# Volume shared with HAProxy (user 99, group "node"). The file makes Docker copy
# the owner and mode to the new volume.
RUN mkdir -p /certs && touch /certs/.keep && chown -R node:node /certs && chmod 770 /certs
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY backend/ ./
COPY --from=frontend /build/backend/public ./public
# Build date when none is given (image built without ops/update.sh)
RUN date -u +%Y-%m-%dT%H:%M:%SZ > /app/.build-date
# The "node" account of the official Node image (UID 1000)
# hadolint ignore=DL3066
USER node
EXPOSE 3000
CMD ["node", "src/server.js"]
