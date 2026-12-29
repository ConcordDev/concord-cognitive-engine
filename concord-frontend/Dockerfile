# Frontend Dockerfile
# Uses node:26-bookworm-slim (Debian glibc) rather than alpine: the
# Next.js toolchain pulls glibc-linked native binaries (@next/swc,
# @sentry/cli) and alpine's musl libc is a recurring source of silent
# build breakage. Debian-slim trades ~40MB of image size for a
# build/runtime environment that matches the host CI runners.
# To fully pin with SHA256 digest (recommended for production):
#   docker pull node:26-bookworm-slim && docker inspect --format='{{index .RepoDigests 0}}' node:26-bookworm-slim
# Then replace: FROM node:26-bookworm-slim@sha256:<digest> AS base
FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS base

# Apply OS security patches. The FROM above is digest-pinned, which freezes the
# base at the bits it had when built — Debian security updates published
# afterwards never reach it, so a pinned layer only accumulates CVEs. Verified
# 2026-07-28 against Docker Hub that this digest IS the current
# `node:20-bookworm-slim`, so there is no newer base to move to; upgrading
# in-layer is the only way to pick up fixed CVEs.
#
# Unlike the backend image this one installed no OS packages at all, so it had
# no apt step whatsoever and shipped the base's packages untouched.
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*

# Install dependencies only when needed
FROM base AS deps
WORKDIR /app
ENV npm_config_cache=/tmp/npm-cache

# Copy package files and npm configuration
COPY package*.json ./
COPY .npmrc ./

# Install dependencies with retry logic
# The .npmrc contains retry settings for network resilience
RUN npm ci || (sleep 5 && npm ci) || (sleep 10 && npm ci)

# Rebuild the source code only when needed
FROM base AS builder
WORKDIR /app

# bzip2: next.config.js vendors the Pyodide runtime at build time from a
# .tar.bz2 release asset; bookworm-slim ships tar without bzip2, so the
# extraction failed and the build (correctly) refused to ship without it.
# Builder stage only; the runtime image is unchanged.
RUN apt-get update && apt-get install -y --no-install-recommends bzip2 && rm -rf /var/lib/apt/lists/*

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Build arguments for API and Socket URLs
# When omitted, Next.js reads .env.production (https://concord-os.org).
# Override at build time: docker build --build-arg NEXT_PUBLIC_API_URL=https://...
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_SOCKET_URL
# Air-gap build (docs/AIRGAP.md): NEXT_PUBLIC_* vars are baked in at build
# time, so an air-gap frontend image is built with these set and must not
# be reused for a connected deployment.
ARG NEXT_PUBLIC_CONCORD_AIRGAP
ARG NEXT_PUBLIC_CONCORD_TILE_URL
ARG NEXT_PUBLIC_CONCORD_TERRAIN_TILE_URL
ENV NEXT_PUBLIC_CONCORD_AIRGAP=$NEXT_PUBLIC_CONCORD_AIRGAP
ENV NEXT_PUBLIC_CONCORD_TILE_URL=$NEXT_PUBLIC_CONCORD_TILE_URL
ENV NEXT_PUBLIC_CONCORD_TERRAIN_TILE_URL=$NEXT_PUBLIC_CONCORD_TERRAIN_TILE_URL

# Optional CI-only build controls (defaults keep full checks enabled)
ARG CI_SKIP_TYPECHECK=0
ARG CI_SKIP_LINT_IN_BUILD=0
ENV CI_SKIP_TYPECHECK=$CI_SKIP_TYPECHECK
ENV CI_SKIP_LINT_IN_BUILD=$CI_SKIP_LINT_IN_BUILD

# Build Next.js app
# Skip prophet-check (requires ../server which isn't in the Docker context).
# Bump Node heap to 6GB — default ~3.8GB OOMs on the full 1.3M-line
# codebase + 175 lenses + Sentry webpack passes. Same fix as ci.yml's
# direct-node build step.
RUN NODE_OPTIONS="--max-old-space-size=6144" npx next build

# Production image, copy all the files and run next
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_CACHE_DIR=/data/next-cache
ENV npm_config_cache=/data/npm-cache

# Create non-root user. groupadd/useradd are from the `passwd` package
# (always present in debian-slim); the alpine busybox addgroup/adduser
# flag syntax does not carry over.
RUN groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs nextjs
RUN mkdir -p /data/next-cache /data/npm-cache
RUN chown -R nextjs:nodejs /data

# Copy public folder
COPY --from=builder /app/public ./public

# Set the correct permission for prerender cache
RUN mkdir .next
RUN chown nextjs:nodejs .next

# Copy standalone output
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs

EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

# Health check for container orchestration
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD node -e "const http = require('http'); const options = { host: 'localhost', port: 3000, path: '/', timeout: 5000 }; const req = http.request(options, (res) => { process.exit(res.statusCode === 200 ? 0 : 1); }); req.on('error', () => process.exit(1)); req.end();"

CMD ["node", "server.js"]
