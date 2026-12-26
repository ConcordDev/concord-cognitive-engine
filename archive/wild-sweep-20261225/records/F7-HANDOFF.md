# F7 HANDOFF — Shared computers (draft only, stays off)

First pass built + walked, ready for independent security audit.
Builder does not grade it: not generational, not merged, not
deployed, not live. Money off. **Does not merge until Claude's full
security review and Ramaj both say so.**

## Stack

- Branch `local/wild-sweep-held-20261225`, worktree `~/workspace/wild-sweep/wt`
- F6 generational head `12df1b2060` rebased onto live main
  `312a512727` (main drifted one commit, zero file overlap with the
  stack; backup branch `local/wild-sweep-pre-f7-rebase-20261226`;
  first rebase attempt aborted on a stale-index local-changes error,
  retry after `git update-index --refresh` was conflict-free, 77
  commits) → F7 base `bb943f2f26` → head `1a71d9b708`
  (backend `9d2338ba47`, screens `767a339b3c`, lint `134c599d8c`,
  walk polish `1a71d9b708`)
- Diff 15 files +1,564/−0. Patch `f7.patch` 85,312 B sha256
  `32dea20a…e3e7`, reverse-apply checked.
- Migration 561 was free (main took 562 earlier; 561 = F7 as planned).

## Built

- Flag `CONCORD_SHARED_COMPUTERS=1` exact-string only, default off.
  Off: machine routes 404, person actions refuse
  `shared_computers_off`, panel shows honest-off copy and pairs
  nothing. Client mirror via client-config flag `sharedComputers`.
  Documented in `.env.example`.
- Own machines only, no stranger hint anywhere (grep-pinned in
  tests). Pod-jobs router/lib untouched; F7 has its own
  per-machine-key surface (`server/routes/shared-computers.js`,
  mounted before global auth, key is the only auth).
- Pairing: person names the computer, server mints a 12-symbol code
  (~59 bits, look-alike-free alphabet), stored hashed, 10-minute
  expiry, single-use atomic consume in an immediate transaction,
  generic refusal for wrong/expired/used (no oracle), per-source
  attempt cap 10/hour (hashed source, DB-backed), code minting cap
  5/hour/owner. Machine receives a 32-byte key shown once; server
  stores SHA-256 hash + 10-char prefix only.
- Every machine call re-authenticates the key (hash lookup +
  timingSafeEqual); removed machine fails auth at once (next claim/
  complete/heartbeat 401). Pause claims nothing (in-flight may
  complete), resume/remove are person presses; remove confirms
  consequence inline.
- Fixed job list, named engine checks only, manifest opSchema
  contracts: `engine.openfoam.cavity`, `engine.code-aster.tension`,
  `engine.swmm.runoff`. No exec/echo/code/file kind exists to
  enqueue or claim. Enqueue refuses extra fields, non-finite,
  missing/wrong types, oversized; idempotency key required with
  fingerprint (double press one job, clash refused); queued cap 20.
- Claim is owner-scoped server-side from the key row (never a
  self-asserted id), one lease per machine, 10-minute lease,
  heartbeat extends. Payload = job id + kind + checked request
  numbers only — no owner name/id/files. Lease expiry requeues,
  attempts cap 3 then `shared_job_failed_attempts`.
- Complete validates before keep: lease-holding machine only,
  result ≤256 KiB, exact top-level shape, status enum
  PASS/FAIL/NOT_COMPUTED, values exact opSchema fields finite,
  provenance engine/version must match the manifest. Kernel hash
  match → labelled kernel-verified; mismatch/absent → kept only as
  machine-reported unverified, never silently trusted. Wrong/
  oversized results refused, job requeues or fails by name, refusal
  recorded in the ledger. Double complete same result = one kept
  result; different = `already_done`.
- Ledger (`shared_machine_events`): paired/queued/finished/
  result_refused/requeued/failed/paused/resumed/removed with
  reasons; panel "What it did" newest-first with totals + show-more.
- Actions `shared_computers.status/pair-start/pause/resume/remove/
  enqueue` (button + Kay same action, owner check every action);
  pair/pause/resume/remove/enqueue ask-first HIGH in
  `lib/ask-first.js` (classify pinned). No generic press action.
- Screen: Settings → Account & Security, "Your computers" panel
  (no new app): add + code/expiry, machine list status/key-prefix/
  last-seen, pause/resume/remove-confirm, queue-a-checked-job forms
  for the three kinds, jobs with reported results + provenance
  note, ledger, honest empty/loading/error/stale states, ≥14px/
  ≥40px targets.
- `docs/SHARED_COMPUTERS.md`: sent / not sent / what could go wrong
  / what stops it, merge-gate sentence included.
- Migration 561: machines/pairing-codes/jobs/events/attempts +
  indexes, partial-shape ensure/repair, dup idempotency-key
  clearing, down drops. No money columns.

## Tests (exact)

- Fail-before recorded `f7/fail-before.log` (lib absent → suite
  fails to load).
- Server `tests/shared-computers.test.js` **20/20**: flag variants +
  off actions/status, routes 404 off, pair once + raw code/key
  absent from DB, expired=wrong generic, rate caps, removed key
  stops + cross-account not_found/empty, pause/resume, fixed list
  (exec/echo refused), extra/non-finite/missing refused,
  idempotency, cross-person claim zero + payload numbers only,
  lease requeue/attempts cap, heartbeat extends + non-lease
  refused, kernel-verified keep + double-complete, hash-mismatch
  unverified label, wrong/oversized/bad-status/provenance refused
  + ledger, ask-first HIGH, migration partial/up/down, copy greps
  (stranger/money/certified), key hash/prefix.
- Touched server: shared+town **46/46**, client-config+pod-jobs
  **21/21**.
- Frontend panel **4/4**; with WorldPhysics+TownSquare panels
  **26/26**. ESLint changed server clean; frontend 0 errors, 1
  warning (set-state-in-effect fetch pattern, same as siblings —
  named). Scoped tsc alias-unresolved only (`@/…`); full-app tsc
  owed CI/memory.

## Walk (exact-final, isolated TEST DB `f7/devdata`)

Dev servers on this VM, flag on, fresh TEST accounts, simulated
machine = labelled TEST script process over HTTP (no real machine,
no Tailscale). Desktop 1440 + fresh-load 390: **15/15 assertions**
(`f7/walk.mjs`, `f7/walk-log.json`) — empty honest, own-machines
copy, pairing code+expiry shown, simulated pair, used code refused,
machine listed prefix-only, queue via UI, claim numbers-only,
complete kernel-verified (real kernel file hash), ledger
paired/queued/finished, overflow 0 both, pause claims nothing,
remove → next claim 401, account B sees none of A, phone machine +
ledger. Screenshots `f7/screenshots/` 01–05 PNG+WebP, 02+04 viewed.
Console errors 16 (401 auth-refresh noise class).
Walk-found fix: phone showed "No computers paired yet" beside the
removed machine — now only when no machines at all; panel tests
rerun 4/4, committed. (Exact-final code after that one-line polish
was not re-walked; screenshot 04 predates it.)
Flag-off: backend restarted without the flag on the same TEST DB —
all four machine routes **404** live; panel honest-off screenshot
05, assertion PASS (`f7/walk-off.mjs`).
First walk attempt read the panel before client-config resolved
(off copy flash) — walk waits for config now; product behaviour is
defaults-off until config loads, named here.

## Seams for Claude / auditor

- Full security review + merge gate: Claude + Ramaj both say so.
- Result trust: kernel-hash mismatch kept-but-labelled unverified
  (builder choice); strictness + spot-recheck/recompute policy is
  Claude's. A PASS is on reported numbers.
- Starter job set = the three verified kernels; breadth is Claude's.
- Machine client packaging/install story does not exist yet (walk
  used a TEST script); transport/TLS/hosting posture for
  non-loopback machines is an operator/Claude decision — draft
  assumes operator-controlled reach, public-internet exposure not
  decided here.
- Rate-limit numbers (10/hr source, 5 codes/hr, queue 20, lease
  10 min, caps 256 KiB) are builder-chosen, named for review.
- Kay chat unwalked (brains offline); ask-first pinned at action
  level. Full-app tsc owed CI. F1/F6 acceleration via runVersion
  seam not wired in draft, named honestly.

## Pass 2 (Audit-1 defects 1–10)

Ready for defects-only independent security re-audit. Builder does
not grade it: not generational, not merged/deployed/live, draft
stays off, merge gate Claude + Ramaj stands.

- Head `db3a1f8448` (backend `e399e25413`, screens `db3a1f8448`) on
  first-pass `1a71d9b708`, base `bb943f2f26`. Pass-2 diff 8 files
  +917/−179; cumulative F7 15 files +2,302/−0. Patches:
  `f7.patch` 123,945 B sha256 `36282b9d…babd`, `f7-pass2.patch`
  80,905 B sha256 `de4f46af…ce5`, both reverse-apply checked.
- Fail-before: server 19 pass / 10 fail (`f7/pass2-fail-before.log`,
  incl. updated rate pin), frontend 4 pass / 3 fail
  (`f7/pass2-fe-fail-before.log`).
- Defect 1: router flag gate before body parse — flag-off
  malformed/oversized plain 404; flag-on malformed 400 / oversized
  413 / lib throw 500, all generic JSON, no stack/paths/HTML.
- Defect 2: migration 561 shape truth — `hasSharedSchema` verifies
  real tables, column affinities/PK, no extra NOT NULL/trigger/
  CHECK/FK/generated/strict/without-rowid/collate, no extra
  unique/index, required UNIQUE key/code hash, exact named-index
  semantics (columns/order/desc/collation/unique/partial
  predicate), temp-schema squats. Safe partials repair (missing
  tables/columns incl. new `leased_at`, wrong named indexes
  rebuilt, missing UNIQUE indexed when no dup rows, dup
  idempotency keys cleared); hostile shapes preserved and refused
  generically (`shared_computers_unavailable`), never raw throws.
  Ensure DDL once per handle per schema_version fingerprint.
- Defect 3: corrupt queued rows (non-listed kind, unparseable or
  out-of-range request) fail by name `shared_job_corrupt` with
  ledger event and claim continues; machine status allowlist
  active/paused in auth and machine-side guards.
- Defect 4: pairing failures recorded atomically in the immediate
  transaction (rows capped at 10), success resets source failures,
  valid code never hard-blocked by shared-source failures
  (entropy + expiry is the stop; numbers Claude's seam). Mint and
  enqueue cap checks also atomic.
- Defect 5: named input ranges refuse absurd values (rainMm
  0–1000, endTime (0,120], lengthM (0,1000], areaM2 (0,10], ePa
  (0,1e13], forceN ±1e9); heartbeat extends lease only to a
  60-minute total hold cap from claim (`leased_at`); panel empty
  field needs a number, never queues 0.
- Defect 6: removing a machine requeues its leased job at once
  (attempts unchanged, ledger `requeued`) in the same transaction.
- Defect 7: canonical JSON fingerprint + double-complete compare
  ignore key order.
- Defect 8: jobs/ledger paginate separately server + panel
  show-more each; pairing code counts down and clears at expiry.
- Defect 9: walk logging redacts code/key patterns; pass-2 walk
  log + JSON verified 0 codes / 0 keys.
- Defect 10: provenance exact (no extra fields), kernelHash must
  be 64-hex or refused; valid-hex mismatch still kept labelled
  machine-reported unverified.
- Tests exact at head: server shared **29/29**, touched
  shared+town **55/55**, client-config+pod-jobs **21/21**;
  frontend panel **7/7**, with WorldPhysics+TownSquare **29/29**.
  ESLint changed server clean; frontend 0 errors / 1 named
  set-state-in-effect warning (fetch pattern, as before). Scoped
  tsc alias-only (`@/...`); full-app tsc owed CI/memory.
- Walk exact-final, isolated TEST DB `f7/devdata-pass2`, simulated
  TEST machines over HTTP, no real machine/Tailscale: desktop 1440
  + fresh-load 390 **22/22** (`f7/walk-pass2.mjs`,
  `f7/walk-pass2-run.log`) — empty/own-copy, code+countdown, pair,
  used refused, prefix-only, queue/claim numbers-only,
  kernel-verified complete, ledger, overflow 0, leased second job,
  remove → 401 + leased requeued at once (DB-checked), second
  machine claim past corrupt head (corrupt rows failed by name,
  DB-checked), requeued job completed, ledger requeued+corrupt,
  pause claims nothing, account B sees none, phone machine+ledger
  overflow 0. Screenshots `f7/screenshots-pass2/` 01–04 + 06
  PNG+WebP, 04 + 06 viewed. Console errors 16 (401 auth-refresh
  noise class). First walk run failed the ledger-text assertion on
  reload timing; wait hardened, rerun clean 22/22, named here.
- Flag-off restart same DB: panel honest-off PASS, malformed and
  oversized bodies plain 404 PASS (`f7/walk-off-pass2.mjs`),
  screenshot 05 PNG+WebP. Servers stopped, ports free, tree clean,
  next-env restored.
- Seams unchanged: Claude full security review + merge gate,
  result-trust/recheck, job breadth, machine client packaging,
  transport/TLS/hosting, rate/range/lease numbers, Kay unwalked
  brains-offline, full tsc CI, F1/F6 runVersion unwired.
  Generational draft verdict → archive package.

## Pass 3 (Audit-2 defects 1–2)

Ready for defects-only independent security re-audit. Builder does
not grade it: not generational, not merged/deployed/live, draft
stays off, merge gate Claude + Ramaj stands.

- Head `7adc0408f1` (single backend commit) on pass-2 `db3a1f8448`,
  base `bb943f2f26`. Pass-3 diff 2 files +162/−21; cumulative F7
  15 files +2,443/−0. Patches: `f7.patch` 131,747 B sha256
  `7d656118…1218`, `f7-pass3.patch` 12,817 B sha256
  `5234ee02…3904`, both reverse-apply checked, diff-check clean.
- Fail-before: server 29 pass / 2 fail (`f7/pass3-fail-before.log`,
  both new pins), pass-after 31/31.
- Defect 1: heartbeat hold cap anchors bounded — a missing,
  non-finite, future, or inconsistent `leased_at` (every pre-pass-2
  lease has it NULL) stamps `min(now, lease_until − LEASE_MS)`
  persisted on first heartbeat, so the 60-minute cap converges
  instead of resetting per beat; a corrupt far-future `lease_until`
  is clamped down to the cap. Pin covers NULL beats at
  +64/+70/+80/+110/+121/+200m (anchor +60m, hard cap +120m),
  far-future anchor, and corrupt text anchor + year-out expiry.
- Defect 2: machine lib never trusts the caller's object —
  `machineClaim`/`machineComplete`/`machineHeartbeat` re-read the
  machine row (status allowlist active/paused, key-hash must match
  the row; an id alone is not a credential). Claim re-checks status
  inside its transaction (removal/pause race), heartbeat lease
  extension and complete's final update guard on a still-usable
  machine row. Pin: stale pre-removal object refused on claim,
  heartbeat, and complete with the job left queued; stale active
  object after pause claims nothing, heartbeat reports fresh
  `paused`, in-flight completes; stale paused object after resume
  claims; corrupt row status refuses.
- Tests exact at head: server shared **31/31**, touched
  shared+town **57/57**, client-config+pod-jobs **21/21**;
  frontend panel+siblings **29/29** (panel 7/7, no frontend files
  changed in pass 3). ESLint server changed clean; frontend
  0 errors / 1 named set-state-in-effect warning. Full-app tsc
  owed CI/memory.
- Walk exact-final, isolated TEST DB `f7/devdata-pass3`, simulated
  TEST machine over HTTP, no real machine/Tailscale: desktop 1440
  + fresh-load 390 **18/18** (`f7/walk-pass3.mjs`,
  `f7/walk-pass3-run.log`) — pair, queue, claim, legacy NULL-anchor
  lease seeded in TEST DB (`lease_until` +70m) heartbeat stamps
  bounded anchor and clamps `lease_until` to +10m (cap anchor+60m),
  anchor stable across beats, remove-then-claim/heartbeat 401 with
  leased job requeued (DB-checked), second machine pause-then-claim
  claims nothing and heartbeat reports paused, phone machines +
  ledger, overflow 0 both. Screenshots `f7/screenshots-pass3/`
  01–04 PNG+WebP, 01 + 04 viewed. Console errors 11 (401
  auth-refresh noise class). First walk run failed one walk-script
  assertion (anchor expected at +60m; it stamps at first beat) —
  script fixed, rerun clean 18/18, named here. Walk log/JSON
  secret-pattern grep 0. Servers stopped, ports free, tree clean,
  next-env restored.
- Seams unchanged: Claude full security review + merge gate,
  result-trust/recheck, job breadth, machine client packaging,
  transport/TLS/hosting, rate/range/lease numbers, Kay unwalked
  brains-offline, full tsc CI, F1/F6 runVersion unwired.
  Generational draft verdict → archive package.

## Pass 4 (Audit-3 expired-lease defect)

Ready for defects-only independent security re-audit. Builder does
not grade it: not generational, not merged/deployed/live, draft
stays off, merge gate Claude + Ramaj stands.

- Head `34bb46550e` (single backend commit) on pass-3 `7adc0408f1`,
  base `bb943f2f26`. Pass-4 diff 2 files +102/−6; cumulative F7
  15 files +2,539/−0. Patches: `f7.patch` 137,152 B sha256
  `e531e6a8…69c7`, `f7-pass4.patch` 10,224 B sha256
  `0ceeaf2d…4ce`, both reverse-apply checked, diff-check clean.
- Fail-before: server 31 pass / 1 fail (`f7/pass4-fail-before.log`,
  the new pin: expired heartbeat returned ok and resurrected),
  pass-after 32/32.
- Defect: an expired lease never resurrects. `machineHeartbeat`
  at/after `lease_until` sweeps/requeues the job (attempt counted
  as a disappearance, ledger `requeued`) and refuses
  `lease_expired` instead of extending to the 60-minute hold cap;
  a later heartbeat is a plain liveness beat with no double count.
  `machineComplete` checks expiry before any heartbeat extension,
  so an expired complete refuses `lease_expired` and keeps no
  result. Extension and final-keep updates are also guarded on a
  still-live `lease_until` in SQL. Just-before-expiry heartbeat
  still extends, and a complete inside the extended lease is kept
  (pinned). The pass-2 hold-cap and pass-3 anchor pins now beat on
  a live chain (each beat before expiry) instead of encoding the
  old resurrection.
- Tests exact at head: server shared **32/32**, touched
  shared+town **58/58**, client-config+pod-jobs **21/21**;
  frontend panel+siblings **29/29** (panel 7/7, no frontend files
  changed in pass 4). ESLint server changed clean; frontend
  0 errors / 1 named set-state-in-effect warning. Full-app tsc
  owed CI/memory.
- Walk exact-final, isolated TEST DB `f7/devdata-pass4`, simulated
  TEST machine over HTTP, no real machine/Tailscale: desktop 1440
  + fresh-load 390 **17/17** (`f7/walk-pass4.mjs`,
  `f7/walk-pass4-run.log`) — pair, queue, claim, lease seeded
  expired in TEST DB (claimed 55m ago, ran out 45m ago) heartbeat
  refused `lease_expired` + requeued attempts 1 DB-checked, later
  heartbeat ok no double count, re-claim, expired again, complete
  refused `lease_expired` + requeued attempts 2 result not kept
  DB-checked, third claim, live heartbeat extends, panel ledger
  two `requeued — lease ran out` rows, phone machine + ledger,
  overflow 0 both. Screenshots `f7/screenshots-pass4/` 01–02
  PNG+WebP, both viewed (desktop leased attempts 2 + two requeued
  rows; phone panel, machine name truncates in card, overflow 0).
  Console errors 11 (401 auth-refresh noise class). First walk run
  17/17 with the panel heading at the screenshot's bottom edge;
  shot scroll hardened and rerun clean 17/17, named here. Walk
  log/JSON secret-pattern grep 0. Servers stopped, ports free,
  tree clean, next-env restored.
- Seams unchanged: Claude full security review + merge gate,
  result-trust/recheck, job breadth, machine client packaging,
  transport/TLS/hosting, rate/range/lease numbers, Kay unwalked
  brains-offline, full tsc CI, F1/F6 runVersion unwired.
  Generational draft verdict → archive package.

## Pass 5 (Audit-4 attempts-cap copy)

Ready for defects-only independent security re-audit. Builder does
not grade it: not generational, not merged/deployed/live, draft
stays off, merge gate Claude + Ramaj stands.

- Head `c277a7f8fc` (single backend commit) on pass-4 `34bb46550e`,
  base `bb943f2f26`. Pass-5 diff 2 files +105/−6; cumulative F7
  15 files +2,638/−0. Patches: `f7.patch` 142,149 B sha256
  `b55aa5d2…9d55`, `f7-pass5.patch` 7,021 B sha256
  `f4128137…60f7`, both reverse-apply checked, diff-check clean.
- Fail-before: server 32 pass / 1 fail (`f7/pass5-fail-before.log`,
  the new pin: cap heartbeat message was "queued again"),
  pass-after 33/33.
- Defect: the expired-lease refusal is worded from the post-sweep
  status (`leaseExpiredFail`). At the attempts cap the sweep fails
  the job permanently (`shared_job_failed_attempts`), so expired
  heartbeat and expired complete now say "The lease ran out and
  the job has used its attempts." — never "queued again". Under
  the cap the copy is unchanged ("queued again", pinned beside the
  cap shapes). Heartbeat captures the expired job ids before the
  sweep and reads their statuses after; mixed queued+failed and
  raced/other outcomes get copy claiming neither state.
- Tests exact at head: server shared **33/33**, touched
  shared+town **59/59**, client-config+pod-jobs **21/21**;
  frontend panel+siblings **29/29** (panel 7/7, no frontend files
  changed in pass 5). ESLint server changed clean; frontend
  0 errors / 1 named set-state-in-effect warning. Full-app tsc
  owed CI/memory.
- Walk exact-final, isolated TEST DB `f7/devdata-pass5`, simulated
  TEST machine over HTTP, no real machine/Tailscale: desktop 1440
  + fresh-load 390 **17/17** (`f7/walk-pass5.mjs`,
  `f7/walk-pass5-run.log`) — pair, queue, claim, attempts seeded
  to 2 + lease seeded expired in TEST DB, heartbeat refused
  `lease_expired` "used its attempts" + job failed attempts 3
  DB-checked, second job same via expired complete (result not
  kept), third under-cap job expired heartbeat "queued again" +
  requeued attempts 1, panel jobs failed×2 attempts 3 + queued
  attempts 1, ledger failed "disappeared too many times" ×2 +
  requeued, phone machine + ledger, overflow 0 both. Screenshots
  `f7/screenshots-pass5/` 01–02 PNG+WebP, both viewed (desktop
  failed/queued jobs + ledger; phone panel, machine name truncates
  in card, overflow 0). Console errors 11 (401 auth-refresh noise
  class). Walk log/JSON secret-pattern grep 0. Servers stopped,
  ports free, tree clean, next-env restored.
- Seams unchanged: Claude full security review + merge gate,
  result-trust/recheck, job breadth, machine client packaging,
  transport/TLS/hosting, rate/range/lease numbers, Kay unwalked
  brains-offline, full tsc CI, F1/F6 runVersion unwired.
  Generational draft verdict → archive package.
