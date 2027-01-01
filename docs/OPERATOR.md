> **Written earlier, last changed 2026-12-02.** Kept here because code refers to it. Its counts, plans and hosting details may be out of date. For what is true now, read [`STATUS.md`](STATUS.md).

# Operator Guide — Running Your Own Concord

Concord is **infrastructure you own**. This is what it takes to run your own instance — for yourself, for a small org, or as a federation peer.

---

## Hardware (recommended)

- **GPU**: NVIDIA A40 (48GB GDDR6, Ampere) — the current real deployment target (`docker-compose.yml`, "target: single NVIDIA A40"), which runs 7 Ollama service instances (Phase D scale-out) with a documented VRAM budget of ~40.3GB committed / ~7.7GB headroom. Concord's code-level fallback models (`server/lib/brain-config.js`) were originally sized for a smaller NVIDIA RTX PRO 4500 Blackwell (32GB) — you can still run on that card or smaller with smaller models, see the brain table in `CLAUDE.md`. The A40 deployment overrides the conscious brain to a larger 32B-q4_K_M model via `BRAIN_CONSCIOUS_MODEL`.
- **CPU**: 9 vCPU minimum for the A40 target above (the box's real constraint is CPU, not VRAM — 7 Ollama containers plus backend/frontend/nginx/redis/qdrant/prometheus/grafana share those cores). No `cpuset` pinning is configured anywhere in `docker-compose.yml` — only soft `cpus:` cgroup limits, which sum to roughly 2x the box's real core count across all services (burst headroom, not a hard guarantee); Node's own worker pools (`server/workers/macro-pool.js`, `server/workers/heartbeat-pool.js`) size themselves off `os.cpus()` (the host's visible core count), not the backend container's own `cpus:` quota, so they can size up past their actual allotment on a host with more visible cores than the container's limit.
- **RAM**: 64GB+ (32GB for Node heap, 32GB headroom for OS + Ollama + DB). The A40 target's own box budget is ~50GB RAM total (see `docker-compose.yml`).
- **Storage**: 200GB+ NVMe. Models are ~70GB; DTU corpus growth is modest (~50KB/DTU average).
- **Network**: Static IP if federating. Bandwidth: federation polling is light (~1MB/hour), DTU exports/imports can spike to 100MB/min during user migration.

You can run on lower specs; performance scales with cuts to brain quality and concurrent users.

---

## First Run

```bash
git clone https://github.com/<your-fork>/concord-cognitive-engine
cd concord-cognitive-engine
./setup.sh                  # installs deps + creates data dirs + .env + runs migrations
docker-compose up           # starts the full 13-service stack (backend + frontend + nginx + certbot + prometheus + grafana + redis + qdrant + 5 Ollama brains)
```

### RunPod + Cloudflare Tunnel (recommended for solo operators)

If you're renting GPU on RunPod (or any GPU box without a stable inbound IP), the easiest deploy shape is a Cloudflare Tunnel sidecar — outbound-only connection from the GPU container to Cloudflare's edge, free TLS, your-own-domain, no inbound ports.

1. Boot a RunPod pod with Docker support.
2. Mount a Network Volume at `/workspace` and set `DB_PATH=/workspace/concord.db` so your DTU corpus survives restarts. Mount another to `/root/.ollama` so the ~70GB of brain models persist.
3. Clone the repo into the pod, run `./setup.sh`.
4. Run `bash infra/cloudflare/setup-tunnel.sh` — interactive helper that walks you through tunnel creation in the Cloudflare Zero Trust dashboard.
5. Bring up the stack including the tunnel sidecar:

   ```bash
   docker compose \
     -f docker-compose.yml \
     -f infra/cloudflare/docker-compose.cloudflared.yml \
     up -d
   ```

Within ~5 seconds, `https://concord.<your-domain>.com` is live with TLS. See `infra/cloudflare/README.md` for full RunPod-specific notes (storage, GPU sizing, ~$310-520/mo cost estimate, troubleshooting).

### Required env vars (production)

```bash
JWT_SECRET=<32+ random bytes>
NODE_ENV=production
MAX_OLD_SPACE_SIZE=32768
DB_PATH=/var/lib/concord/concord.db        # outside the repo
PORT=5050
```

### Brain endpoints (defaults match docker-compose)

```bash
BRAIN_CONSCIOUS_URL=http://localhost:11434
BRAIN_SUBCONSCIOUS_URL=http://localhost:11435
BRAIN_UTILITY_URL=http://localhost:11436
BRAIN_REPAIR_URL=http://localhost:11437
BRAIN_VISION_URL=http://localhost:11438
```

### Optional cap overrides

```bash
CONCORD_MAX_SHADOWS=50000              # DTU shadow cap
CONCORD_LLM_QUEUE_DEPTH=1000           # concurrent prompt queue
CONCORD_DOWNLOADS_PER_USER=25
CONCORD_DIALOGUE_MAX_CONCURRENT=50
```

### Phase kill-switches

Each Phase 1-6 cycle has a kill-switch env var if you want to disable it on your instance:

```bash
CONCORD_PERSONAL_BEATS=0      # Phase 3 — no beats from goddess
CONCORD_NPC_ROUTINES=0        # Phase 4a — NPCs stand still
CONCORD_NPC_ECONOMY=0         # Phase 4b — no resource flows
CONCORD_LATTICE_QUESTS=0      # Phase 4c — drift findings stay quiet
CONCORD_KNOWLEDGE_TRADE=0     # Phase 1.5 — no NPC marketplace participation
CONCORD_SEASONS=0             # Phase 5c — single perma-season
CONCORD_LAND_CLAIMS=0         # Phase 5a — no maintenance ticks (claims persist)
```

---

## Federation

To accept incoming DTU flows from peers:

```bash
CONCORD_FEDERATION_TOKEN=<random 32-byte token>
```

Peers calling `/api/world/social-shadows` must include `Authorization: Bearer <token>`.

To send to peers: configure peer URLs in your federation registry (see `lib/cnet-federation.js#configurePeers`).

---

## Constitutional Constants

These are **not** environment overrides. They are gated by governance:

- **Marketplace fees** (`server/economy/fees.js`: 1.46% coin fee + 4% marketplace fee, 5.46% combined at transaction; fee split 80/10/10. The server.js 70/20/10 seller split was retired by GB-1630, 2026-12-02; royalties run through the royalty cascade)
- **Royalty cascade** (`MAX_ROYALTY_RATE 0.30`, `INITIAL_ROYALTY_RATE 0.21`, `ROYALTY_HALVING 2`, `ROYALTY_FLOOR 0.0005`, `MAX_CASCADE_DEPTH 50`)
- **14-day withdrawal hold** (`server/economy/withdrawals.js#WITHDRAWAL_HOLD_HOURS 336`)

If you're operating a federation peer, these must match across instances or royalty math diverges. **Do not change them without governance approval.**

---

## Operator Economics

If you run an instance and other people use it:

- **Marketplace fee** (5%) accumulates in your treasury wallet, not Anthropic's, not Concord-Inc's. There is no Concord-Inc.
- **Coin deposits** are 1:1. The card pays processing plus a 10¢ service fee on top; the 10¢ stays in the reserve behind the coins.
- Storage / compute costs are yours.
- You set your own ToS, your own moderation, your own deplatforming policy.

You can offer a hosted Concord as a service (charge a subscription on top of the marketplace fee) or run it as a community asset (subsidize the box, no markup). The substrate doesn't care.

---

## Running the Test Suite Before You Trust It

```bash
cd server
npm test          # ~250 Tier-2 + 4 Tier-3 E2E, ~1.5 minutes
node scripts/run-detectors.js --diff    # 0 critical / 0 high / 0 medium added
npm run smoke
```

```bash
cd concord-frontend
npm run lint
npm run type-check
npm run test:run
```

---

## Backup & Restore

The DB file at `DB_PATH` is the entire substrate. Stop the server, copy the file, you have a complete snapshot.

```bash
# nightly cron
sqlite3 /var/lib/concord/concord.db ".backup /var/backups/concord/$(date -u +%Y%m%d).db"
```

The backup-restore round-trip is regression-tested. To restore:

```bash
systemctl stop concord
cp /var/backups/concord/<date>.db /var/lib/concord/concord.db
systemctl start concord
```

DTU corpus migration to another instance: use `dtu_portability.export` (Phase 6b), not raw DB copy. The export envelope verifies cryptographically; a raw DB copy doesn't.

---

## Monitoring

Prometheus scrape at `/metrics` (port 5050). Alerts in `monitoring/prometheus/alerts.yml`. Two Grafana dashboards ship:

- `concord-overview.json` — request rate, latency, status.
- `concord-phases-1-6.json` — substrate health: heartbeats, beats, economy flows, drift→quest+region, deaths, seasons, claims, discovery latency.

The most important metric: `rate(concord_heartbeat_skipped_total[5m])`. If it's > 0 for more than 5 minutes, your tick budget is blown — the substrate is starving.

---

## Background AI

Citizens, dreams, quality checks and autogen call the models on their own.
`CONCORD_AI_INTENSITY` decides when. The default is `idle`, and production does
not need to set it.

| `CONCORD_AI_INTENSITY` | What runs |
|---|---|
| `idle` (default, also for a typo) | nothing, unless there is demand |
| `low` | as idle, plus the daily jobs that keep a budget of their own |
| `normal` | always on |
| `off` | nothing, demand or not |

Demand means a real person active in the last 30 minutes (signed in; not a test
account, an agent or an API key, nor a tab left open with no input for five
minutes), or work somebody asked for, such as an admin's trigger. Without it no
background model is called, NPCs start no conversations, their empty practice
isn't recorded and only people's accounts dream. Except at `normal`, NPCs talk
only in worlds with a player in them. Health checks, cleanup and the repair
observer always run, and people's own requests are never held back by this.

| Setting | Default | What it does |
|---|---|---|
| `CONCORD_BACKGROUND_AI_ACTIVE_MINUTES` | `30` | how long somebody counts as here |
| `CONCORD_BACKGROUND_AI_PER_HOUR` | `60` | calls per subsystem per hour |
| `CONCORD_BACKGROUND_AI_CAPS` | | caps for single subsystems, `communication:20,dream:5` |

A model that answers 404 or 5xx, or not at all, three times in a row is left
alone for 5 minutes, then longer each time up to 6 hours. `GET
/api/admin/background-governor` shows the intensity, whether there is demand, who
spent it, what was refused and what is being left alone, under `providers.backgroundAi`. Exact daily counts per
subsystem are in `ai_usage_daily` (`ai_allowance_feature`, `background:<name>`).

## Updating

Concord migrations are append-only. To update:

```bash
git pull
cd server && npm install
npm run migrate            # applies any new migrations
systemctl restart concord
```

The Tier-3 E2E test (`tests/e2e/full-loop.test.js`) pins the cross-phase wiring. If a refactor breaks any phase's integration, this test surfaces it before you deploy.

---

## Keeping the database small

Concord's logs about itself are cleaned up every 10 minutes, starting 3 minutes
after boot, on every host. A run takes at most a minute, so a large backlog goes
over several hours.

| Kept for | What |
|---|---|
| 1 day | embodied signals past their decay time; messages and tasks still pending |
| 7 days | other embodied signals; affect events that moved nothing, and the system's own; NPC conversations (closed as soon as they expire); settled brain interactions |
| 14 days | inference spans, the emergent activity feed, answered messages and finished tasks, quality approvals, the event timeline |
| 30 days | billing telemetry (daily totals stay in `provider_billing_daily`), quality rejections, skill and affect events, macro calls; 90 days for macro calls that cost something |
| 3 days | NPC day plans (`npc_schedules`) |
| 30 days | the world's own small print: NPC trades and ambitions, settled ecology alerts, finished journeys, weather and animal births, predictions that never came true; the citizens' daily counters; Concord's checks of its own code. 60 days for what citizens noted down, 90 for faction moves and goddess messages. What people and NPCs did (`world_consequences`) is kept |
| 30 days, then archived | `runtime_execution_ledger`, `dhtp_metrics`, `dhtp_field_outcomes`, `creature_affect_trace`, `combat_flows` |
| The newest | 20,000 training rows per brain (`CONCORD_BRAIN_POSITIVE_ROWS_MAX`), 150,000 stored vectors per model (`CONCORD_EMBEDDING_CACHE_MAX`) |

Most rows are written to `data/archive/<table>/<day>.jsonl.gz` before they go;
embodied signals, NPC conversations and day plans, the timeline, billing telemetry,
daily counters and the code checks are not.
Nothing deletes the archive: move or delete it when you like. What people made is
never touched. `CONCORD_LOG_RETENTION=0` stops the cleanup; windows are set by the
`envDays` names in `server/lib/log-retention.js`.

Removing rows leaves empty space inside the file, which new rows reuse. To give it
back to the disk, stop the server and run this by hand. Nothing runs it for you,
and it needs free space about the size of the finished file:

```bash
cd server
npm run db:compact            # says how much it would save
npm run db:compact -- --yes   # does it, and keeps the old file beside the new one
```

## When to Ask for Help

- Heartbeat overruns sustained > 10 min: post in #concord-ops with the dashboard screenshot.
- Federation peer rejecting your handshake: check that `CONCORD_FEDERATION_TOKEN` matches AND your routes/world-narrative.js exports the v1 shape.
- Royalty cascade math seems off: check `tests/royalty-cascade.test.js` runs green against your DB. If it fails, you have a constants drift; do not deploy.
