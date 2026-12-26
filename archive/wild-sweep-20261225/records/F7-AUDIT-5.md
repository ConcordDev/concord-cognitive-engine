# F7 AUDIT 5 — Shared computers Pass 5 (draft, stays off)

Independent security re-audit, 2026-12-26. Builder did not grade.
Worktree clean at `c277a7f8fc`, probes scratch only
(`f7-audit5-tmp/probe.mjs`, workspace TMPDIR), no
push/PR/merge/deploy/Tailscale/deletion/machine contact. Money
off, local held, draft only — merge gate stands: Claude + Ramaj
both say so.

## Verdict: GENERATIONAL for F7's draft scope — archive package next, stop the F7 loop, no Pass 6.
## Nothing HIGH, no cross-owner leak, no exec path. Generational means draft headless scope, not merged/deployed/live; F7 still does not merge until Claude and Ramaj both say so.

## Reruns exact

- Server shared+town+client-config+pod-jobs **80/80** in one run
  (59 + 21 as claimed; shared alone 33 in that basis).
- Frontend panel+WorldPhysics+TownSquare **29/29** (panel 7).
- ESLint changed server clean; frontend 0 errors, 1 named
  set-state-in-effect warning as claimed.
- Cumulative diff 15 files +2,638/−0, pass-5 diff 2 files
  +105/−6 exact, diff-check clean; `f7.patch` 142,149 B sha256
  `b55aa5d2…9d55`, `f7-pass5.patch` 7,021 B sha256
  `f4128137…60f7`, both reverse-apply OK. Fail-before server
  32 pass / 1 fail matches log (cap heartbeat message was
  "queued again").
- Live main `312a512727` unchanged (ls-remote) and ancestor;
  migration 561 in tree, no collision (560/562 neighbours).
- Greps clean: no stranger/marketplace/lend/pool hint in lib/
  routes/panel/docs. Every remaining "queued again" site
  checked against real state: sweep ledger (under-cap branch
  only), remove-machine requeue (attempts unchanged, job really
  queued), `refuseResult` (already distinguishes the cap).
  Walk 17/17 ASSERT PASS in pass-5 log; screenshots 01
  (desktop failed×2 attempts 3 + queued attempts 1, ledger
  failed×2 + requeued, prefix-only key, own-machines copy) and
  02 (phone panel, name truncates in card, overflow 0) viewed.
  Walk log/JSON secret-pattern grep 0 (only the words "pairing
  code shown"). Full-app tsc owed CI/memory (no frontend files
  changed pass 5).

## Audit-4 defect closed, re-executed

Independent probe **23 pass / 0 fail** (first-draft fixture
errors were the auditor's: extra triggers trip the schema
fingerprint and refuse generically before any sweep, attempts
is NOT NULL — both corrected and rerun; the trigger refusal is
itself the pass-2 hostile-shape defense working).

- Cap heartbeat and cap complete at exact expiry: refused
  `lease_expired`, "The lease ran out and the job has used its
  attempts.", never "queued again"; job `failed`, attempts 3,
  result not kept (also with an invalid result shape — expiry
  is judged before validation). Double cap heartbeat: second
  beat plain ok, exactly one ledger `failed` event.
- Mixed multi-lease heartbeat (one cap, one under, corrupt
  second lease): "some jobs are queued again and some have
  used their attempts" — statuses failed+queued exactly.
  Two-failed and two-queued plural copy exact.
- Raced reclaim: second machine sweeps+claims first; first
  machine's heartbeat is plain ok and does not touch the
  second lease; its complete is `not_leased`. The neutral
  raced copy ("The lease ran out.") for a status read landing
  on leased/done/deleted is code-inspected — sequentially
  unreachable, and the trigger route to force it is refused
  generically by the schema fingerprint with the job untouched.
- Corrupt attempts: 7 → failed attempts 8 with cap copy;
  negative → queued-again copy, attempts −4 (bounded, honest).
- Cross-owner cap complete: `not_found`, job untouched
  (leased, attempts 2 — a stranger cannot force the terminal
  transition or read its copy); cross-owner claim takes
  nothing. Paused machine cap heartbeat: used-attempts copy +
  status `paused`. Cap-failed job never claimable again.
- Just-before-expiry beat at attempts 2 still extends and the
  complete inside the extended lease is kept — the cap copy
  never fires on a live lease.
- Fresh: flag exact-`"1"` only, `hasSharedSchema` true,
  exec kind refused, status honest-off; ask-first/cross-owner/
  migration pins green in the 80 rerun.

Trivial/seams not looped: remove-machine message says "its
jobs are queued again" even with no leased job (generic copy,
state never misrepresented for an actual job); corrupt NULL
`lease_until` bounded by hold cap; unlimited pairing attempts
(entropy+expiry is the stop, numbers Claude's), idempotency
key 200-char slice, attempt-row growth, refusal timing;
Claude seams — full security review + merge gate,
result-trust/recheck policy, job-set breadth, machine client
packaging, transport/TLS/hosting posture, rate/range/lease
numbers, Kay unwalked brains-offline, full tsc CI, F1/F6
runVersion acceleration unwired.

Generational draft verdict → Wild Sweep archive package (F4
capped residual named in archive; F7 merge still Claude+Ramaj,
draft stays off until then).
