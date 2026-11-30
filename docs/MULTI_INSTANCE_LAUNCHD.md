# Multi-instance launchd scaffold (no pm2 cluster)

**Status (2026-09-09):** scaffold + heartbeat guard landed. **Dutch override:**
dual-HTTP activating carefully on the 16 GB Mac with `--max-old-space-size=3072`
per process (not 8192). Auto-rollback to single instance if OOM/swap death.
A40 still preferred for headroom; Mac is honesty-constrained.

## Why

One Node event loop is the measured ceiling. Dual HTTP workers raise that
ceiling **if and only if** exactly one process runs the emergent tick. pm2
cluster is intentionally **not** used here (F0: no `pm2 stop`/`delete`; Mac
self-host is launchd).

## Guard (code)

`server/server.js`:

| Env | Effect |
|---|---|
| `NODE_APP_INSTANCE` unset or `0` | `IS_HEARTBEAT_NODE=true` — may run `startHeartbeat` + governor |
| `NODE_APP_INSTANCE=1` (or any non-`0`) | skips tick (`heartbeat_skipped_non_primary_instance`) |
| `CONCORD_DISABLE_HEARTBEAT=true` | always skip (HTTP-only / paired with heartbeat-only process) |
| `CONCORD_HEARTBEAT_ONLY=1` | run tick, bind **no** HTTP port |

Default (no vars) remains single-process, byte-identical to before.

Pinned by `server/tests/concurrency-process-modes.test.js`.

## Two shapes

### A) Dual HTTP (preferred next step when RAM allows)

1. Primary: `infra/launchd/com.concord.backend.plist.example` → `PORT=5050`,
   `NODE_APP_INSTANCE=0`, `CONCORD_DTU_SIDECAR=1`.
2. Worker: `infra/launchd/com.concord.backend-i1.plist.example` → `PORT=5051`,
   `NODE_APP_INSTANCE=1`, `CONCORD_DTU_SIDECAR=1`.
3. Point nginx / Cloudflare tunnel upstream at both ports (sticky sessions for
   socket.io when Redis adapter is live — see `docs/REDIS_STICKY_SESSIONS.md` +
   `infra/nginx/sticky-sessions.conf.example`).

### B) HTTP + heartbeat-only (Tier 1 D)

1. Every HTTP worker: `CONCORD_DISABLE_HEARTBEAT=true` + `CONCORD_DTU_SIDECAR=1`.
2. Sim: `infra/launchd/com.concord.heartbeat.plist.example` (`CONCORD_HEARTBEAT_ONLY=1`).
3. See `docs/CONCURRENCY_CEILING_AUDIT.md` §7.

Never run B's heartbeat plist **and** leave instance 0 with heartbeat enabled —
that double-runs the sim.

## Activation checklist (A40 preferred; Mac OK with 3072 heaps + rollback)

1. Confirm free RAM (≥16 GB free after Ollama + sidecar) and disk headroom.
2. Copy example plists → `~/Library/LaunchAgents/`, replace `PLACEHOLDER_*`.
   Pull secrets from existing `.env` / current backend plist — **do not paste
   tokens into the repo**.
3. Ensure `com.concord.dtu-sidecar` is running (`CONCORD_DTU_SIDECAR=1` on HTTP).
4. `launchctl bootstrap` / `kickstart` primary first, confirm `/health` +
   `governor_heartbeat_boot {ok:true}` on i0.
5. Start i1; confirm log `heartbeat_skipped_non_primary_instance` and `/health`
   on `:5051`.
6. Flip nginx upstream; watch health p95 + `concord_heartbeat_ticks_total`
   (must stay non-zero on exactly one process).

## The second copy runs no background jobs (2026-11-29)

**Measured.** Until this change, `NODE_APP_INSTANCE=1` only skipped the heartbeat. Two copies were run on one copy of a 60k-DTU database (production env, 3 GB heap, `--expose-gc`) and left idle for 5 minutes. The second copy repeated the primary's work on the shared database:
- the full embedding backfill;
- the retro-tag pass (60,006 DTUs tagged, 60,611 lens artifacts written);
- a database backup, into the same backup folder;
- the autonomous crons.

The guard is now in `server/lib/instance-role.js`. `skipOnSecondary(job)` stops 26 kinds of background job from starting on a secondary copy:
- **embeddings:** the semantic, archive and E5 embedding backfills;
- **tagging and backups:** retro-tagging, the startup, periodic and auto backups;
- **maintenance:** SQLite stats refresh, ops-log prune, artifact and photo GC, integrity check, lens sync, attachment and reminder cleanup;
- **simulation:** NPC simulators and world cycles;
- **autonomous jobs:** HLM pass, ghost-fleet secondary heartbeat, minor agents, weekly council, chicken3 cron, auto-promotion, initiative tick;
- **outbound:** analytics snapshots and webhook delivery, marketplace heartbeat, feed ingest.

Jobs that only clear a copy's own memory (rate-limit, session and cache sweeps), metrics and the event-loop monitors still run on every copy. Each skip is logged once as `background_job_skipped_secondary`. The heartbeat guard uses the same definition. A single server, with `NODE_APP_INSTANCE` unset, runs exactly as before. Pinned by `server/tests/instance-role.test.js`.

The same 5 idle minutes, measured for the second process only:

| second process on :5072 | CPU time | RSS |
|---|---:|---:|
| `NODE_APP_INSTANCE=1`, before | 128 s | 1.49 GB |
| `NODE_APP_INSTANCE=1`, with the guard | **21 s** | **1.35 GB** |
| read-only replica (`CONCORD_READ_REPLICA=1`, the runbook's env) | 12 s | 0.65 GB |

**What a write looks like across copies (measured, two copies, one database):**

| | sidecar off | sidecar on (#2443) |
|---|---|---|
| a session from one copy works on the other | yes | yes |
| open a DTU by id that the other copy saved | yes | yes |
| that DTU in the other copy's `/api/dtus` list | **no** on the secondary (its in-memory list is stale); yes on the primary | yes, both ways |

**Not measured, so treat it as sticky:**
- chat `STATE.sessions`, which `docs/REDIS_STICKY_SESSIONS.md` says is process-local;
- socket.io, which has no Redis adapter yet;
- per-process rate-limit counters: each copy counts on its own, so two copies roughly double the limits;
- lens artifacts written through `/api/lens/run`.

### Which to turn on first

**The read replica plus the read router** (`engines/concord-read-router/RUNBOOK.md`), not the :5051 copy:
- it costs half the RAM (0.65 GB against 1.35 GB);
- it takes the read traffic the capacity test found to be the bottleneck (the DTU list);
- its router already falls back to the primary on any error.

The Cloudflare tunnel sends a hostname to one port. It can't balance two ports or keep a person on one copy, so the :5051 copy also needs something in front that keeps each signed-in person on one copy (nginx with `infra/nginx/sticky-sessions.conf.example`). None of that is in the Mac deploy today.

Turn the :5051 copy on when the RAM is there and the router is in front. The copy is off until its plist is loaded, so nothing changes on the Mac until then.

### Turning the :5051 copy on (later)

1. Prerequisites: the DTU sidecar running, and #2443 merged (otherwise lists on the copy go stale, as measured above). Check free memory leaves room for 1.4 GB more.
2. Copy `infra/launchd/com.concord.backend-i1.plist.example` to `~/Library/LaunchAgents/com.concord.backend-i1.plist`, fill in the `PLACEHOLDER_*` values, and copy the secrets from the primary's plist (never into the repo).
3. Run `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.concord.backend-i1.plist`.
4. Check: `curl -s localhost:5051/health` returns 200. The copy's log shows `heartbeat_skipped_non_primary_instance` and a `background_job_skipped_secondary` line per job, and no `backfill_start`, `retro_tag_starting` or `backup_startup_running`.
5. It takes no traffic until something routes to :5051 (step 3 of the activation checklist above).

## Rollback

Unload i1 (and/or heartbeat) plists; leave a single backend with neither
`NODE_APP_INSTANCE` nor `CONCORD_DISABLE_HEARTBEAT` set. Instant.

## Still open (not this scaffold)

- STATE write-through: Tier S `_SESSION_ACTIVITY` + `_macroRateLimits` Redis
  write-behind landed (`server/lib/concurrency/shared-state.js`). Chat
  `STATE.sessions` still sticky-required.
- Redis for socket.io adapter (needs working `redis`/`@redis/client` install).
- Read-replica + read-router (RAM-gated; `engines/concord-read-router/RUNBOOK.md`).
