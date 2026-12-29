# Backend Dockerfile (glibc-based for onnxruntime compatibility)
# Pin to Node 26.x LTS for reproducibility.
# To fully pin with SHA256 digest (recommended for production):
#   docker pull node:26-bookworm-slim
#   docker inspect --format='{{index .RepoDigests 0}}' node:26-bookworm-slim
# Then replace the FROM line with: FROM node:26-bookworm-slim@sha256:<digest> AS base
FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS base

# Install build tools for native modules (better-sqlite3) and runtime deps.
# z3 is the SMT checker for reason.verify's formal-proof gate (lib/proof-gate.js);
# it's optional at runtime (the gate degrades to verdict:"unavailable" without it)
# but baking it into the image makes the proof gate live out of the box.
# `apt-get upgrade` is deliberate, not boilerplate. The FROM above is
# digest-pinned, which freezes the base at the exact bits it had when built —
# so Debian security patches published AFTERWARDS never reach the image, and
# the pinned layer only accumulates CVEs over time. Verified 2026-07-28 that
# the pin is NOT merely stale: querying Docker Hub for the current
# `node:26-bookworm-slim` returns this same digest
# (sha256:2cf067cf...), so there is no newer base to move to and upgrading
# packages in-layer is the only way to pick up fixed CVEs.
#
# This is what makes the Trivy gate's `ignore-unfixed: true` honest: we apply
# every fix that exists, then decline to fail on the ones that don't.
RUN apt-get update && apt-get upgrade -y && apt-get install -y \
    curl \
    ca-certificates \
    python3 \
    python3-venv \
    libgl1 \
    libx11-6 \
    make \
    g++ \
    z3 \
    && rm -rf /var/lib/apt/lists/*

# ConKay's kernels, one venv (lib/conkay/chem/cantera.js falls back to
# CONKAY_OCC_PYTHON, so both must live in it):
#   - OpenCascade (cadquery-ocp): real solids, the cad.solid-check volume
#     cross-check and STEP export of builds (lib/conkay/geometry/conkay_solids_occ.py).
#     OCP links libGL / libX11 (installed above) even though nothing is rendered.
#   - Cantera: chemical equilibrium, ignition delay and flame speed (chem.* solvers).
# Without them those checks report NOT_COMPUTED with how to install them.
RUN python3 -m venv /opt/conkay-occ \
    && /opt/conkay-occ/bin/pip install --no-cache-dir cadquery-ocp==7.8.1.1.post1 cantera==3.2.0
ENV CONKAY_OCC_PYTHON=/opt/conkay-occ/bin/python

WORKDIR /app

# Copy package files and npm configuration
COPY package*.json ./
COPY .npmrc ./

# Install production deps with retry logic
# The .npmrc contains retry settings for network resilience
RUN npm ci --omit=dev || (sleep 5 && npm ci --omit=dev) || (sleep 10 && npm ci --omit=dev)

# Copy app code
COPY . .

# Run tests before building production image — build fails if any test fails
ENV NODE_ENV=test
ENV CONCORD_NO_LISTEN=true
RUN node --test 'tests/auth.test.js' 'tests/brain-routing.test.js' 'tests/dtu.test.js' 'tests/semantic-cache.test.js' 'tests/embeddings.test.js' 'tests/marketplace.test.js' 'tests/heartbeat.test.js' 'tests/api-endpoints.test.js' || (echo "Tests failed — aborting build" && exit 1)

ENV NODE_ENV=production
ENV PORT=5050
ENV DATA_DIR=/data
ENV STATE_PATH=/data/concord_state.json
ENV npm_config_cache=/data/npm-cache

# Ensure xenova transformers cache dir exists (optional dep; avoids noisy log warnings)
RUN mkdir -p /app/node_modules/@xenova/transformers/.cache && chmod 775 /app/node_modules/@xenova/transformers/.cache

# Air-gap model pre-bundle (docs/AIRGAP.md): with CONCORD_PREBUNDLE_MODELS=1
# the embeddings + Demucs models are baked into /opt/concord-models at build
# time so a CONCORD_AIRGAP=1 runtime never downloads them. Default off —
# connected builds keep the fetch-on-first-use behaviour.
ARG CONCORD_PREBUNDLE_MODELS=0
ENV CONCORD_MODELS_DIR=/opt/concord-models
RUN mkdir -p /opt/concord-models \
    && if [ "$CONCORD_PREBUNDLE_MODELS" = "1" ]; then sh scripts/prebundle-models.sh /opt/concord-models; fi

# Create non-root user
RUN groupadd -g 1001 nodejs && \
    useradd -m -u 1001 -g nodejs concord && \
    mkdir -p /data /data/npm-cache && chown -R concord:nodejs /data /opt/concord-models

USER concord

EXPOSE 5050

HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD curl -f http://localhost:5050/health || exit 1

CMD ["node", "server.js"]
