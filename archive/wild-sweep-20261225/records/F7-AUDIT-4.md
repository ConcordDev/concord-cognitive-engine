# F7 AUDIT 4 — Shared computers Pass 4 (draft, stays off)

Independent security re-audit, 2026-12-26. Builder did not grade.
Worktree clean at `34bb46550e`, probes scratch only
(`f7-audit4-tmp/probe.mjs`, workspace TMPDIR), no
push/PR/merge/deploy/Tailscale/deletion/machine contact. Money
off, local held, draft only — merge gate stands: Claude + Ramaj
both say so.

## Verdict: trust it — small Pass 5 (attempts-cap copy only), then archive.
## Not quite generational yet; nothing HIGH, no cross-owner leak, no exec path.

## Reruns exact

- Server shared+town+client-config+pod-jobs **79/79** in one run
  (58 + 21 as claimed; shared alone 32 in that basis).
- Frontend panel+WorldPhysics+TownSquare **29/29** (panel 7).
- ESLint changed server clean; frontend 0 errors, 1 named
  set-state-in-effect warning as claimed.
- Cumulative diff 15 files +2,539/−0, pass-4 diff 2 files
  +102/−6 exact, diff-check clean; `f7.patch` 137,152 B sha256
  `e531e6a8…69c7`, `f7-pass4.patch` 10,224 B sha256
  `0ceeaf2d…4ce`, both reverse-apply OK. Fail-before server
  31 pass / 1 fail matches log (expired heartbeat returned ok
  and resurrected).
- Live main `312a512727` unchanged (ls-remote) and ancestor;
  migration 561 in tree, no collision (560/562 neighbours).
- Greps clean: no stranger/marketplace/lend/pool hint in lib/
  routes/panel/docs. Walk 17/17 ASSERT PASS in pass-4 log;
  screenshots 01 (desktop leased attempts 2, two requeued
  ledger rows, prefix-only key, own-machines copy) and 02
  (phone panel, name truncates in card, overflow 0) viewed.
  Walk log/JSON secret-pattern grep 0. First-run shot-scroll
  hardening named in handoff, rerun clean.
- Full-app tsc owed CI/memory (no frontend files changed pass 4).

## Audit-3 defect closed, re-executed

Independent probe **28 pass / 2 fail**, both fails the Pass-5
address below (one root cause, two faces; one first-draft probe
fail was the auditor's own arithmetic, corrected and rerun).

- Expired heartbeat (+55m, audit-3 shape) refused
  `lease_expired`, job requeued attempts 1 machine/lease
  cleared, later beat plain ok with no double count and one
  ledger `requeued` event. Exact-expiry heartbeat likewise.
- Just-before-expiry beat (lease_until − 1ms) still extends a
  full lease; complete inside the extended lease kept.
  Complete 1ms before expiry kept; exact-expiry and +55m
  completes refused `lease_expired`, result not kept,
  attempts +1. Expired complete with an invalid result shape
  still `lease_expired` with exactly one attempt counted.
- Double expired complete: second is `not_leased`, attempts
  counted once. Complete after an expired heartbeat likewise.
  Sequential double-complete same result `alreadyRecorded`,
  different result `already_done`.
- Cross-owner complete on an expired job: `not_found`, job
  untouched (leased, attempts 0 — a stranger cannot force the
  sweep or the attempt count); cross-owner claim takes
  nothing, sweep requeues for the owner only.
- Wrong-hash stale object heartbeat on an expired lease:
  `machine_key_refused`, job untouched. Paused machine expired
  heartbeat: `lease_expired` + status `paused`, requeued.
- Second machine claims the requeued job; first machine's
  heartbeat is plain ok and does not touch the second lease;
  first machine's complete after re-lease is `not_leased`.
- Live chain beats every 9m to the 60-minute hold cap,
  lease_until exactly at cap; beat at the exact cap refused
  `lease_expired`, requeued attempts 1.
- Complete of a live job while a second (corrupt multi-lease)
  expired lease exists: live result kept, expired job
  requeued attempts 1. Heartbeat after done: plain ok.
- Fresh: flag exact-`"1"` only (7 variants off),
  `hasSharedSchema` true on migrated DB; ask-first/cross-owner/
  migration pins green in the 79 rerun.

## Pass-5 defect (executed, canonical path)

**At the attempts cap, the expired-lease response still says
"queued again" while the job has failed permanently.** Job at
attempts 2, lease expires, heartbeat (or complete) at/after
`lease_until`: sweep correctly fails the job
(`status='failed'`, attempts 3,
`refusal_reason='shared_job_failed_attempts'`, ledger honest),
but both responses return
`lease_expired` / "The lease ran out; the job is queued
again." The job is not queued again and never will be — a
machine client (or a person reading the API result) is told a
state that does not exist, on a designed terminal path, not a
corrupt shape. `refuseResult` already distinguishes this exact
case ("the job has used its attempts"); the two pass-4
responses do not. Panel/ledger are honest, canonical state is
protected — small, not HIGH — but response copy must agree
with real state. Fix structurally: after the sweep, read the
job's post-sweep status and word the refusal accordingly
(failed vs queued) in both `machineHeartbeat` and
`machineComplete`; pin expired heartbeat and expired complete
at the cap (failed + honest copy) beside the under-cap shapes
already pinned.

Trivial/seams not looped: corrupt NULL `lease_until` leased row
heartbeats to the 60-minute hold cap and completes inside it
(bounded, claim always writes an expiry); corrupt multi-lease
heartbeat returns `lease_expired` without extending the live
sibling that beat (next beat extends; claim enforces one
lease); unlimited pairing attempts (entropy+expiry is the
stop, numbers Claude's), idempotency key 200-char slice,
attempt-row growth, refusal timing; Claude seams — full
security review + merge gate, result-trust/recheck policy,
job-set breadth, machine client packaging, transport/TLS/
hosting posture, rate/range/lease numbers, Kay unwalked
brains-offline, full tsc CI, F1/F6 runVersion acceleration
unwired.

Pass 5 = attempts-cap copy defect only, pins fail-before/
pass-after, walk expired-at-cap desktop+fresh390, defects-only
re-audit. Generational draft verdict → archive package (F4
capped residual named in archive; F7 merge still Claude+Ramaj).
