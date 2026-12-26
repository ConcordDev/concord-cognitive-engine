# F7 PREP — Shared computers (draft only, stays off)

Read-only prep, 2026-12-25, parallel to F3. Sources: prompt F7 whole, AUDIT.md F7,
main-side code read in engine-chain wt (main `5e5a737579` + engine-chain head).
No code edited, no machine contacted, Tailscale untouched.

## Prompt acceptance (verbatim essence)

Own machines only; strangers' machines not in this version, nothing hints they are.
Screen: add my computer, see it, see what it did, pause it, remove it. Pairing
one-time expiring code; per-machine key stored only as hash, removable at once.
Named jobs from a fixed list, checked inputs, never code; machine never sees
another person's work/name/files. Disappeared machine → job requeues. Result
shape+size checked before kept. `docs/SHARED_COMPUTERS.md` one page: sent / not
sent / what could go wrong / what stops it. Tests: removed key stops at once;
expired/used code refused; wrong/oversized result refused; one person's machine
can't take another's job. Claude: full security review; **doesn't merge until
Claude and the owner both say so.** Money off; ask-first pairing (audit map);
say "passed the checks we ran", never safe/certified/guaranteed.

## Existing contracts — exact

### `server/lib/pod-jobs.js` (200 lines) — internal queue, NOT person-machine ready
- `createPodJobQueue({now, leaseMs=60000, maxQueued=500, workerStaleMs=60000})`,
  pure in-memory, injectable clock. Singleton `podJobs`.
- `enqueue(kind, payload, {timeoutMs=30000})` → Promise, never rejects:
  `pod_worker_unavailable` (no worker seen <60s), `pod_queue_full` (500),
  `pod_payload_too_large` (JSON >256KiB), timeout `pod_job_timeout` deletes job.
- `claim(workerId, kinds=[], max=4→clamp32)` FIFO by enqueuedAt, kind filter is
  **free-string match** — any kind string claimable. Lease 60s.
- `complete(id, workerId, {ok,result,error})` only leased owner-worker; **result
  accepted unvalidated, any shape/size**.
- `sweep()` lease expiry → attempts++, requeue; attempts≥3 →
  `pod_job_failed_attempts`. `heartbeat`, `stats()` queued/leased/completed/
  failed/timedOut/workers.
- **No owner/user dimension anywhere. No persistence — restart loses queue,
  workers, history.** "See what it did" cannot be served from this.

### `server/routes/pod-jobs.js` (88 lines) — loopback + shared token
- `podJobsEnabled(env)`: `CONCORD_POD_JOBS==="1"` AND
  `CONCORD_POD_JOB_TOKEN` length ≥32. Off by default. Mounted in server.js
  only when enabled at `/api/internal/pod-jobs`, sweep every 5s, self-test
  enqueues `sha256 {text,rounds:1000}`; status provider `podJobs`.
- Auth: rejects public/proxy headers (cf-ray, x-forwarded-for…) 404, loopback
  socket only 404, bearer token constant-time `timingSafeEqual` else 401.
  JSON limit 512kb. Routes POST `/claim /complete /heartbeat`, GET `/stats`.
- **One shared token for every worker; workerId is self-asserted string.**
  A person's spare computer is not loopback and must never hold a shared
  fleet token. This router stays internal-pod only; F7 needs its own
  per-machine auth surface. Do not widen this router to the internet.

### `scripts/pod-worker.mjs` — handlers include code execution
- Pull worker, env `CONCORD_JOB_API` (default loopback :5051), token required
  never logged, kinds default `echo,sha256`, concurrency clamp 1–16, heartbeat
  15s, backoff 1s→30s, SIGTERM drain.
- `HANDLERS`: `echo` (returns payload), `sha256 {text,rounds≤100000}` →
  `{hex}`, **`exec` — runs submitted python/wat code** in wasmtime sandbox
  (code ≤20000 chars, timeout clamp 1–30s, mem 8–512MB).
- **F7 fixed list must exclude `exec` and `echo` by construction** — named
  engine jobs only. A person machine running submitted code breaks prompt
  rule 3 outright, sandbox or not.

### Engines — `server/lib/conkay/engines/` (how second machine runs today)
- `manifest.js`: `defineEngine/getEngine/listEngines`, entry = id, pinned
  version, licence (GPL/AGPL process-only enforced), envVar, defaultPath,
  healthOp ∈ ops, kernel path, installHint, footprint, `opSchemas[op]`
  `{request:{field:type}, result:{field:type}}`. ~40 entries in `entries/`.
- `run-engine.js`: `runEngine(engineId, op, request, opts)` — request
  schema-validated before spawn (`validateAgainstSpec`, finite numbers),
  absent → NOT_COMPUTED `engine_unavailable:<id>` + install hint, crash/
  garbled/schema-fail → FAIL `engine_failed:<id>:<detail>`, converged:false →
  NOT_COMPUTED with residuals, cache by kernel hash + canonical request,
  provenance `{engine,version,kernelHash}` every result, timeout/thread/
  scratch caps, stdout cap 8MiB.
- `rpc.js`: existing second-machine path — `CONKAY_ENGINE_RPC_URL` /
  per-engine URL + `CONKAY_ENGINE_RPC_TOKEN`, host `createEngineHost`
  mandatory token, FIFO one-at-a-time, queue budget clamp ≤10min,
  `engine_rpc_auth_failed` / `engine_rpc_queue_timeout` named refusals,
  redirect:error so token never follows. **Operator-provisioned single host,
  shared token — same not-person-machine shape as pod-jobs.** F7 is the
  person-owned complement; do not reuse RPC token/endpoint config for it.
- Engine-chain PR #3457 (draft): `runChainAsync` typed checks over verified
  kernels (openfoam cavity, code-aster tension, swmm runoff; no elmer
  thermal). F7 job list should name ops the same verified way — manifest
  op + opSchema is the checked-input contract, no invented fields.

### House patterns to reuse
- Key hash: `server/lib/api-keys.js` — raw key `crypto.randomBytes(32)` shown
  once, stored SHA-256 hash + prefix, constant-time compare. (Its store is
  in-memory; F7 keys must persist in DB.)
- Ask-first: `server/lib/ask-first.js` frozen map `"domain.action": "label"`;
  audit map assigns F7 pairing there. Classify pair + remove (+ pause?) —
  agent prepares, person presses. F3 audit-1 lesson: generic press actions
  must be classified too, internal dispatch must not bypass bridge check.
- Migration idiom: `NNN_name.js`, `up(db)/down(db)`, CREATE TABLE IF NOT
  EXISTS (554 read). Sweep stack tops 557; **561 free at prep, recheck at
  F7 start** (558/559/560 assigned F4/F5/F6; if taken, stop and say so).
- Frontend: lens actions via `lensRun(domain,name,input)`, own component,
  no polling timer (realtime hook), 1440+390, distinct look, work biggest.

## Design plan (builder implements; Claude security-reviews)

### Shape
New owner-scoped layer, pod-jobs untouched:
- `server/lib/shared-computers.js` — machines, pairing, fixed jobs, ledger.
- Domain actions `shared-computers.*` (button + Kay same action, owner check
  every action) registered in `server/domains/index.js` (named shared touch).
- Machine-facing routes separate from internal pod router: claim/complete/
  heartbeat authed by per-machine key (hash lookup + timingSafeEqual),
  mounted only when flag on; flag off → 404 everywhere, screen honest-off.
- Flag: `CONCORD_SHARED_COMPUTERS=1` default off (name builder confirms vs
  house env idiom). Draft-only: even flag-on is owner-opt-in per machine.
- DB-backed ledger (restart survival + "what it did"); leases may be DB rows
  with expiry, sweep requeues — mirror pod-jobs semantics attempts≥3 fail.

### Pairing + key lifecycle
1. Person presses Add (ask-first for Kay) → server mints pairing code:
   crypto-random, ≥40 bits entropy (e.g. 10-char base32), **stored hashed**,
   expiry ≤10 min, bound to owner account, single-use atomic consume
   (conditional UPDATE, cross-process safe — F1/F2/F3 claim lessons).
2. Rate-limit pairing attempts per account + per source; wrong/expired/used
   code → same generic refusal, no oracle which. Attempts cap kills code.
3. Machine presents code once → receives per-machine key (32-byte random,
   shown/transmitted once), server stores SHA-256 hash + prefix + owner +
   name person chose + created/last-seen. Code row consumed same transaction.
4. Every machine call (claim/complete/heartbeat) re-checks key hash +
   machine not paused/removed — **remove = delete/disable row, next call
   401 immediately**, in-flight lease orphaned → sweep requeues job.
5. Pause: machine claims nothing new; in-flight completes or lease-expires.
   Resume explicit person press. Rename person-only.
6. Copy: "your computer", "your machines" only. No "lend to everyone",
   no stranger/pool/marketplace hint anywhere screen/docs/code comments.

### Fixed named jobs, checked inputs
- Allowlist in code, e.g. `engine.run` naming `{engineId, op}` pairs drawn
  from manifest entries with opSchemas — builder picks starter set from
  verified kernels only (engine-chain three are proven contracts), each
  named in handoff. No exec/echo/code/file/shell job kinds exist to claim.
- Enqueue validates: owner owns job, engine/op allowlisted, request passes
  `validateAgainstSpec(opSchemas[op].request)`, finite numbers, payload
  size cap (≤256KiB pod precedent), no extra fields beyond schema
  (strip-or-refuse named — refuse preferred, F2 allowlist lesson).
- Claim filters **owner_id = machine.owner_id AND kind allowlisted AND
  machine capabilities** — machine can only ever receive its owner's jobs;
  payload contains request numbers only, no owner name/id/files/design
  identity beyond what the checked request itself carries.
- Who enqueues in draft: person/Kay action "run this check on my computer"
  for own design check, or test job labelled TEST. No other person's work
  routes here; no autonomous enqueue (intensity rule; draft stays manual).

### Requeue + result validation
- Lease expiry/disappearance → requeue, attempts cap 3 then failed named
  `shared_job_failed_attempts`; enqueue timeout honest, never fake result.
- Complete validates before keep: caller is lease-holding machine, result
  JSON size cap (builder sets ≤1MiB, named; engine stdout precedent 8MiB is
  process-side, kept result is typed scalars), shape vs
  `opSchemas[op].result` via validateAgainstSpec, all numbers finite,
  status enum PASS/FAIL/NOT_COMPUTED only, provenance engine/version/
  kernelHash present and kernelHash matches manifest kernel hash or result
  kept only as machine-reported-unverified — builder/Claude decide, never
  silently trusted. Wrong/oversized → refused, job requeues or fails named,
  refusal recorded in ledger (what it did includes refusals).
- Machine-reported result is untrusted input: label provenance
  "ran on <machine name>, reported by it"; a PASS is "passed the checks we
  ran" on reported numbers. Spot-recheck/recompute seam named for Claude.
- Idempotency: complete twice = one kept result; claim double = one lease;
  enqueue idempotency-key fingerprint (F1/F3 lessons).

### Screen (settings/ops surface, no new app)
Rooms/sections one page: My computers (add → code + expiry countdown real,
list name/status last-seen/paused, pause/resume/remove presses), What it
did (ledger newest: job name, when, outcome, refusal reasons, honest empty),
Off state when flag off (plain: not turned on, nothing paired, no fake
machines). ≥14px/≥40px, fresh-390, distinct look from F1–F6 surfaces.
Remove press confirms consequence: key stops at once, queued jobs requeue.

### Migration 561 (recheck free at start)
`561_shared_computers.js`: `shared_machines` (id, owner_id, name,
key_hash unique, key_prefix, status active/paused/removed, created_at,
last_seen_at, removed_at), `shared_pairing_codes` (id, owner_id, code_hash,
expires_at, consumed_at, attempts, created_at), `shared_jobs` (id,
owner_id, machine_id nullable, kind, engine_id, op, request_json,
status queued/leased/done/failed/refused, attempts, lease_until,
result_json, refusal_reason, idempotency_key, created_at, finished_at).
Indexes owner+status, lease expiry. Partial-shape ensure/repair +
has-tables truth (F2 migration lessons); down drops. No amounts/money cols.

### `docs/SHARED_COMPUTERS.md` (one page, builder writes)
Sent: named job + checked numeric inputs + job id. Not sent: code, files,
other people's anything, account name, keys of other machines. Could go
wrong: stolen key (hash-only, remove at once), guessed pairing code
(expiry/single-use/rate-limit), lying/buggy machine result (shape/size/
finite/schema checks, provenance label, recheck seam), machine disappears
(requeue cap), compromised own machine (own jobs only, pause/remove).
Stops it: flag off default, own-machines only, fixed list, checked inputs,
per-machine revocable key. Merge gate sentence: Claude + owner both say so.

## Threat model (audit-risk list, expanded)
| Threat | Stop |
|---|---|
| Pairing brute force | ≥40-bit code, hashed, 10-min expiry, single-use atomic, attempt cap + rate limit, generic refusal |
| Key theft / DB leak | hash-only storage, prefix display, instant remove checked every call, per-machine blast radius |
| Cross-person job theft | claim query owner-scoped server-side; machine identity from key row, never self-asserted workerId |
| Code execution on machine | fixed named engine jobs; exec/echo kinds do not exist in F7 surface |
| Malicious/oversized result | size cap, schema+finite validation, status enum, provenance/kernel-hash check, refusal ledger |
| Input injection via job | opSchema validation, extra-field refusal, payload cap, numbers finite |
| Queue poisoning / disappearance | lease + sweep requeue, attempts cap, enqueue timeout named |
| Replay | single-use code, lease-bound complete, idempotent complete/enqueue fingerprint |
| Stranger-pool creep | copy/code/docs own-machines only; no discovery, no public list, no hint |
| Agent bypass | pair/remove/pause ask-first incl. generic press; internal dispatch no bridge bypass (F3 HIGH lesson) |
| Flag-off exposure | routes 404, screen honest-off, no pairing possible, pins prove |

## Test pins (fail-before/pass-after, ES-module)
Prompt four first: removed key next claim/complete/heartbeat 401 at once;
expired code refused; used code refused second time; wrong-shape result
refused + oversized refused; person B machine claim returns zero of A's jobs
(executed two-account). Plus: pairing rate-limit/attempt cap, code hash-only
in DB (raw absent), key raw absent DB/logs, pause claims nothing resume
works, lease expiry requeue attempts cap, complete by non-lease machine
refused, double complete one result, enqueue schema/extra-field/non-finite/
oversized refused, exec/echo kind enqueue+claim impossible, flag-off routes
404 + actions refuse, cross-account list/remove/pause not_found, ask-first
classification pair/remove/generic, migration partial/dup repair, result
kernel-hash mismatch handling, ledger records refusals, no stranger copy
grep, money grep clean.

## Walk outline (exact-final, TEST labelled)
Dev server flag-on TEST env only: account A add computer → code shown expiry
→ simulated machine script (local process, labelled TEST, own key) pairs →
see machine → enqueue named engine job (mock/stub kernel result or verified
small op, labelled) → machine claims/completes → ledger what-it-did →
pause claims nothing → resume → remove → machine next call refused screen
shows removed → account B sees none of it → flag-off restart honest-off.
Desktop 1440 + fresh-load 390 every screen, screenshots webp. No real
person machine, no Tailscale, no external contact in walk.

## Seams / Claude gate
Full security review Claude; merge only Claude + Ramaj both say. Named seams:
result trust/recheck policy, kernel-hash enforcement strictness, starter job
set breadth, machine client packaging/install story, transport TLS/hosting
posture for non-loopback machines (draft assumes operator-controlled reach;
public-internet exposure is Claude/owner decision, not builder), rate-limit
numbers, full-app tsc CI. F7 accelerates F1/F6 later via runVersion seam —
not wired in draft unless prompt acceptance needs it; name unwired honestly.
