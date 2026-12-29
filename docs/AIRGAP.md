# Air-gap / zero-egress deployment

Concord can run with **zero outbound internet access**: every feature that
needs the public network refuses cleanly with a structured offline error
(`airgap_offline`) instead of dialling out or faking success, and
everything local — brains on your own hardware, solvers, receipts, MCP,
the full lens surface — keeps working.

## Switches

| Variable | Where | Effect |
| --- | --- | --- |
| `CONCORD_AIRGAP=1` | server env | Master kill-switch (below). |
| `NEXT_PUBLIC_CONCORD_AIRGAP=1` | frontend **build** env | Browser mirror: no external tiles/embeds/cloud backup. Public env vars are baked in at build time — build a separate frontend image for air-gap; never reuse it for a connected deployment. |
| `CONCORD_AIRGAP_ALLOW_HOSTS` | server env | Comma list of dotted internal hostnames to treat as internal (`models.corp.example,*.corp.example`). The only way a public-looking name is allowed. |
| `CONCORD_MODELS_DIR` | server env | Local model directory (embeddings + Demucs). Default `~/.concord/models`; Docker images use `/opt/concord-models`. |
| `NEXT_PUBLIC_CONCORD_TILE_URL` | frontend build env | Local basemap tile template (`/tiles/{z}/{x}/{y}.png`). Without it, air-gap maps render a blank basemap instead of fetching OpenStreetMap. |
| `NEXT_PUBLIC_CONCORD_TERRAIN_TILE_URL` | frontend build env | Local terrain tile template. Without it, contour lines are omitted instead of fetching S3. |

## What `CONCORD_AIRGAP=1` does on the server

Enforcement is layered (`server/lib/airgap.js`):

1. **Deployment profile.** The `airgapped` profile is forced
   (`cloudProviders: false`, local-only worker allowlist) regardless of
   the saved profile, and the saved/forced profile is re-applied on every
   boot. Note: booting under air-gap persists `airgapped` as the saved
   profile; after removing the env var, re-select a profile explicitly if
   you want a different one.
2. **Egress guard.** `globalThis.fetch` is wrapped: any call to a
   non-local host is refused before a socket opens with an
   `AirgapOfflineError` (`code: "airgap_offline"`, `offline: true`).
   Redirects are followed manually and **every hop is re-checked** — a
   local URL that 30x-redirects to a public host is refused, while
   local→local redirects keep normal semantics (method/body rewriting,
   credentials stripped cross-origin, 20-hop bound). Named internal
   hosts are **resolve-pinned**: every resolved address must be
   non-public and the connection is pinned to a validated address, so
   DNS rebinding cannot move it. Local/internal means loopback, RFC1918,
   `*.local` / `*.internal`, single-label service names
   (`ollama-conscious`, `backend`, …), and `CONCORD_AIRGAP_ALLOW_HOSTS`.
   Cloud metadata endpoints (`169.254.169.254`, `169.254.170.2`,
   `100.100.100.200`, `fd00:ec2::254`, `metadata.google.internal`, …)
   are **never** local, not even via the allowlist. Blanket CGNAT
   (`100.64/10`), link-local (`169.254/16`) and `0/8` literals are not
   local either — allowlist the exact host if an internal service truly
   lives there (a named host may still *resolve* to such an address).
3. **Background jobs auto-disable.** Realtime data feeds, corpus ingest,
   the RSS/Atom feed manager, conscious web search, and entity web
   exploration do not run. They return their honest empty/skipped shapes.
4. **Cloud surfaces refuse cleanly.** BYO/platform/free-cloud AI
   providers, the brain endpoint picker's cloud pool, external content
   moderation (including the CSAM image check — high-reach media simply
   cannot be cleared offline, never "safe"), external OAuth JWKS fetches
   (a warm key cache still verifies until it expires), Stripe in both
   its homes (`lib/stripe.js` and `economy/stripe.js`:
   `stripeEnabled()` reads false, the SDK is never constructed or handed
   out, checkout/onboarding/withdrawal refuse structured), the
   domain-direct Stripe actions (accounting/retail/services/government
   payment intents refuse structured before any fetch), the
   Discord/Telegram/email channels and web-push/Expo push (native
   `https.request`/SDK paths the fetch guard cannot see — gated at
   status/`isConfigured` and at every send), messaging adapters
   (Discord/Telegram/WhatsApp/Slack **and Signal/iMessage** — a local
   signal-cli/BlueBubbles bridge still relays to a public network, so
   it reads unconfigured offline), Plaid bank linking (server client
   and the browser Link CDN script), **transactional SMTP**
   (nodemailer: `emailConfigured()` reads false and every send —
   password reset, verification, purchase, commission — refuses
   structured before a transporter exists, local relay or not; tokens
   are still minted for the caller), the **Playwright browser engine**
   (Chromium is a separate process: every method refuses non-local
   URLs before launch, the context route-intercepts every
   subresource/redirect/websocket request so a local page cannot dial
   out, and the chat `browse_url`/`browser_act` tools and computer-use
   navigation surface the same structured refusal; local/internal
   pages still render), **Sentry** (init skipped unless the DSN host
   is local/internal — its transport is invisible to the fetch guard),
   **Cloudflare TURN minting** and the ICE endpoint (no public
   STUN/TURN is served offline), the **error-alert webhook**, the
   **remote-database dial** (a remote-DB target is public by
   construction, so it refuses before DNS), and a **public Redis URL**
   (local/internal Redis keeps working). Worker threads/processes
   install the same fetch guard as the main process. A genuinely local
   OpenAI-compatible endpoint (`local_openai`/`custom_openai` to a
   loopback/internal host) is exempt from the provider refusal; cloud
   provider types are never exempted by a local-looking `baseUrl`,
   because their adapters ignore it.
5. **Models are local-only.** Embeddings load with
   `allowRemoteModels=false` from `CONCORD_MODELS_DIR`; the Demucs
   stem model is never downloaded. If a model was not pre-bundled, the
   feature reports unavailable instead of reaching the network.

The audit log (`server/lib/audit-logger.js`) is hash-chained
(`seq` + `prevHash` + `hash`) in every mode; the hash covers the exact
serialized entry, so disk re-reads verify identically.
`verifyAuditChain(entries)` detects edits, mid-chain deletions, and
reordering. Head/tail **truncation** is only detectable against an
anchor: pass `{ anchor: { seq, hash } }` (a recorded head from
`getAuditChainHead()`) and/or `{ requireGenesis: true }`. The head is
also persisted to `audit.log.head.json` on every write and the chain
resumes past a truncated tail from it, leaving a detectable gap — but
for real truncation evidence, record the head somewhere the log writer
cannot rewrite. Appends are single-writer (ownership-token lockfile + tail re-read
under lock; a stale lock is stolen only from a dead owner, atomically),
so concurrent processes extend one chain instead of forking it. If the
lock cannot be acquired in time, `logAudit` returns an explicitly
degraded, unpersisted entry instead of throwing into the caller — the
loss is visible in the return value and ring buffer, never silent. Entries written before chaining existed verify as
`unchained_entry`.

## What the frontend flag does

- Monaco (code editor, diff viewer, DX web-editor) is always bundled
  locally — no CDN in any mode, and the CSP no longer allowlists one.
- Map tiles / terrain contours use the local tile templates above or
  render without them.
- Cloud backup (Google Drive / Dropbox bridge) refuses every operation
  with `airgap_offline`.
- External video embeds (lesson reader, launch webcast) show an offline
  fallback; same-origin media still plays.
- Plaid bank linking does not render and its CDN script never loads.
  Stripe.js likewise never loads offline (the loader refuses before
  script injection — `strict-dynamic` CSP alone would let a trusted
  script load it).
- WebRTC gets no public STUN/TURN offline (CSP does not govern ICE/UDP):
  default and server-supplied ICE lists are filtered to local hosts,
  so peers connect by host candidates (same LAN) or not at all.
- Sentry (client, server and edge instrumentation) is not initialised
  unless its DSN host is local/internal.
- **CSP tightens in air-gap builds**: `img-src`/`media-src`/`connect-src`
  drop the `https:`/`wss:` blankets and `frame-src` drops YouTube, so
  the browser itself refuses third-party loads. The one appended
  plain-http API origin (`NEXT_PUBLIC_API_URL`) is only allowlisted in
  air-gap builds when its host is actually local/internal. This
  matters because
  the compose/k8s network layer constrains only the server containers —
  it says nothing about the user's browser. External user content
  (remote images, music streams) therefore does not load offline; that
  is the honest air-gap trade.

## Docker Compose

Build while connected, run disconnected:

```bash
docker compose -f docker-compose.yml -f docker-compose.airgap.yml build
docker compose -f docker-compose.yml -f docker-compose.airgap.yml up -d
```

The overlay makes `concord-network` internal-only (containers reach each
other, nothing reaches the internet; published nginx ports still serve
inbound LAN traffic), sets `CONCORD_AIRGAP=1`, builds the frontend with
the public flag, gates certbot off (bring your own certificates), and
pre-bundles models into the backend image
(`CONCORD_PREBUNDLE_MODELS=1`, see below).

## Kubernetes

Apply `k8s/network-policies.airgap.yaml` (default-deny egress + DNS to
kube-dns pods only + intra-namespace only) **instead of** the egress rules in
`k8s/network-policies.yaml` — NetworkPolicies are additive, so the base
file's internet-egress rule would re-open egress if both are applied.
Set `CONCORD_AIRGAP=1` on the backend and build the frontend with
`NEXT_PUBLIC_CONCORD_AIRGAP=1`.

## Pre-bundling models

At build time (the only moment the network is used):

```bash
# Docker: CONCORD_PREBUNDLE_MODELS=1 (the compose overlay sets this)
# By hand:
sh server/scripts/prebundle-models.sh /opt/concord-models
CONCORD_MODELS_DIR=/opt/concord-models
```

This fetches `Xenova/all-MiniLM-L6-v2` (embeddings, both precisions)
into `<dir>/Xenova/all-MiniLM-L6-v2/` and the pinned Demucs ONNX
(SHA-256 verified) to `<dir>/htdemucs.onnx`. Ollama brain models are
operator-managed as usual (`ollama pull` while connected, or copy the
volume).

## Verifying zero egress

```bash
cd server
NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs \
  tests/airgap-zero-egress.test.js tests/airgap-boot.test.js
```

The boot test spawns the real server under `CONCORD_AIRGAP=1` with cloud,
channel, push, Stripe, SMTP, Signal/iMessage bridge, Sentry, TURN,
alert-webhook and external-Redis keys present, records every
fetch/TCP/DNS (including `resolve*`)/UDP/network-child-process attempt
toward a non-local host — with an oracle independent of the production
classifier — walks health/status/MCP/math/receipts plus the ICE
endpoint, a browser-engine fetch attempt, and register/password-reset
(the SMTP send path), settles across staggered boot timers, and fails
if any attempt was made.

## Honest limits

- The fetch guard covers fetch-based egress. Known native-socket paths
  are refused at their feature surface (Stripe SDK, Discord/Telegram/
  email channels, web-push/Expo, all six messaging adapters including
  the Signal/iMessage bridges, Plaid, transactional SMTP, the
  Playwright Chromium engine, Sentry, TURN minting, remote-DB dial,
  public Redis) and by the network layer (compose internal network /
  k8s default-deny). A future dependency that opens its own sockets is
  only caught by the network layer — run with it for defence in depth.
- Chromium resolves named internal hosts itself: the engine's route
  interceptor classifies by hostname, so DNS rebinding of a named
  internal host inside the browser is a network-layer residual (the
  fetch guard's resolve-pinning does not extend into Chromium).
- Operator-configured internal infrastructure (local Redis/Postgres,
  Ollama, sidecars over unix sockets, an internal OTEL collector) is
  local by configuration; pointing those at public hosts is egress the
  classifier refuses where a gate exists (Redis, DB dial) and the
  fetch guard refuses elsewhere.
- The browser guarantee is the tightened CSP plus the gated surfaces
  above; the server network layer does not constrain the user's
  browser. A browser extension or a user pasting a URL elsewhere is out
  of scope, as is any non-Concord software on the machine.
- Named internal hosts are resolved through the configured resolver:
  the DNS query itself reaches that resolver, and an exact-name
  allowlist entry trusts its first resolution (the connection is then
  pinned to it). Use an internal resolver (compose/k8s provide one);
  in Kubernetes, a forwarding cluster resolver can still carry
  DNS-tunnelled names upstream unless forwarding is disabled — the
  guard refuses external names before resolution, but it is not a DNS
  firewall.
- Audit-chain truncation evidence requires recording the chain head
  outside the log directory (see above); the sidecar anchor alone only
  proves the log and sidecar agree.
- Features that are inherently external (cloud AI, payments, external
  moderation, web search, feeds, cloud backup, public tiles/embeds,
  bank linking, external messaging/push) are unavailable offline by
  design. They say so; nothing is simulated.
