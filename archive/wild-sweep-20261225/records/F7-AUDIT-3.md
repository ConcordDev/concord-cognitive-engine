# F7 AUDIT 3 — Shared computers Pass 3 (draft, stays off)

Independent security re-audit, 2026-12-26. Builder did not grade.
Worktree clean at `7adc0408f1`, probes scratch only
(`f7-audit3-tmp/probe.mjs`, workspace TMPDIR), no
push/PR/merge/deploy/Tailscale/deletion/machine contact. Money
off, local held, draft only — merge gate stands: Claude + Ramaj
both say so.

## Verdict: trust it — small Pass 4 (expired-lease only), then archive.
## Not quite generational yet; nothing HIGH, no cross-owner leak, no exec path.

## Reruns exact

- Server shared+town+client-config+pod-jobs **78/78** in one run
  (57 + 21 as claimed; shared alone 31 in that basis).
- Frontend panel+WorldPhysics+TownSquare **29/29** (panel 7).
- ESLint changed server clean; frontend 0 errors, 1 named
  set-state-in-effect warning as claimed.
- Cumulative diff 15 files +2,443/−0, pass-3 diff 2 files
  +162/−21 exact, diff-check clean; `f7.patch` 131,747 B sha256
  `7d656118…1218`, `f7-pass3.patch` 12,817 B sha256
  `5234ee02…3904`, both reverse-apply OK. Fail-before server
  29 pass / 2 fail matches log.
- Live main `312a512727` unchanged (ls-remote) and ancestor;
  migration 561 in tree, no collision.
- Greps clean: no stranger/marketplace/lend/pool hint in lib/
  routes/panel/docs. Walk 18/18 ASSERT PASS in pass-3 log;
  screenshots 01 (legacy-lease desktop, prefix-only, own-machines
  copy) and 04 (phone machines+ledger) viewed, no clipping.
  Walk log/JSON secret-pattern grep 0. First-run walk-script
  assertion failure named in handoff, rerun clean.
- Full-app tsc owed CI/memory (no frontend files changed pass 3).

## Audit-2 defects closed, re-executed

Independent probe **18 pass / 2 fail**, both fails the Pass-4
address below (one root cause, two faces).

1. Heartbeat anchor bounded: NULL anchor beats at
   +64/+70/+80/+110/+121/+200m converge anchor +60m, hard cap
   +120m; far-future anchor + year-out expiry clamped to
   beat+10m; text anchor + NULL expiry stamps bounded anchor;
   epoch anchor never extends into the future. Cap converges,
   never resets per beat.
2. Machine row re-read: stale pre-removal object refused
   `machine_key_refused` on claim, heartbeat, and complete with
   job left queued (removal requeue intact); stale active after
   pause claims nothing and heartbeat reports fresh `paused`;
   stale paused after resume claims; corrupt row status
   refuses; id-only and wrong-hash objects refused (id alone is
   not a credential); caller-object owner/status spoof ignored,
   row wins; second machine claims the requeued job and
   completes while the stale first machine stays refused.
- Fresh: flag/ask-first/cross-owner/migration pins green in the
  78 rerun; no other material defect found.

## Pass-4 defect (executed, canonical path)

**An expired lease resurrects on heartbeat/complete instead of
requeueing.** Claim at T (lease_until T+10m), machine silent,
heartbeat at T+55m: returns ok, `lease_until` extended to the
60-minute hold cap (T+60m), attempts unchanged, job never
requeued. Complete at T+55m likewise succeeds and keeps the
result — `machineComplete` heartbeats (extending the lease)
before its own `lease_until <= at` check, so the
`lease_expired` refusal is unreachable for any lease inside the
hold cap. Docs promise "the lease runs out and the job is
queued again"; in fact a machine silent 11–59 minutes past
expiry silently resumes ownership, starving the owner's other
machines and never counting an attempt, as long as no
sweep-triggering call (another claim, status read) intervenes.
Bounded by the 60-minute cap and same owner/machine only —
small, not HIGH — but lease expiry semantics should not depend
on who calls first. Fix structurally: heartbeat never extends
a lease whose `lease_until <= now` (sweep/requeue it, attempts
counted as disappearance), and complete checks expiry before
any heartbeat extension; pin expired-heartbeat and
expired-complete (both `lease_expired`/requeued, attempts +1),
plus the just-before-expiry heartbeat still extending.

Trivial/seams not looped: attempt recording capped but attempts
unlimited (entropy+expiry is the stop, numbers Claude's),
idempotency key 200-char slice, attempt-row growth, refusal
timing; Claude seams — full security review + merge gate,
result-trust/recheck policy, job-set breadth, machine client
packaging, transport/TLS/hosting posture, rate/range/lease
numbers, Kay unwalked brains-offline, full tsc CI, F1/F6
runVersion acceleration unwired.

Pass 4 = expired-lease defect only, pins fail-before/pass-after,
walk expired-lease heartbeat/complete desktop+fresh390,
defects-only re-audit. Generational draft verdict → archive
package (F4 capped residual named in archive; F7 merge still
Claude+Ramaj).
