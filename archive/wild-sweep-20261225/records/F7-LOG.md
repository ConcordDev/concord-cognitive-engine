# F7 LOG — Shared computers (draft only)

- 2026-12-26 first pass: F6 generational `12df1b2060` rebased onto
  live main `312a512727` (zero overlap, backup branch
  `local/wild-sweep-pre-f7-rebase-20261226`, stale-index abort then
  clean retry) → base `bb943f2f26`. Migration 561 free.
- Backend `9d2338ba47`: lib (pairing hashed single-use expiring
  code, per-machine key hash-only instant remove, fixed three
  engine jobs opSchema-checked, owner-scoped claim, lease/requeue/
  attempts cap, result shape/size/finite/provenance validation,
  kernel-verified vs machine-reported label, ledger), domain
  actions ask-first HIGH, machine routes flag-off 404, migration
  561, docs/SHARED_COMPUTERS.md, env + client-config flag.
  Pod-jobs untouched.
- Screens `767a339b3c`: Settings "Your computers" panel + test,
  settings mount, useClientConfig flag type.
- Tests: server 20/20, touched 46/46 + 21/21, frontend 4/4
  (26/26 with sibling panels), lint server clean / FE 0 errors
  1 named warning, scoped tsc alias-only, full owed CI.
  Fail-before `f7/fail-before.log`.
- Walk flag-on TEST DB: 15/15 desktop 1440 + fresh 390, simulated
  TEST machine pair/claim/complete, pause/remove/B-isolation;
  screenshots 01–04 viewed 02+04. Walk-found false-empty beside
  removed machine fixed `1a71d9b708`, panel 4/4 rerun (not
  re-walked after polish, named in handoff).
- Flag-off restart same DB: routes 404 ×4 live, panel honest-off
  screenshot 05 PASS.
- Head `1a71d9b708`, diff 15 files +1,564/−0, `f7.patch` 85,312 B
  sha256 `32dea20a…e3e7` reverse-checked. Servers stopped, ports
  free, tree clean, next-env restored.
- Ready independent security audit; not generational. Merge gate:
  Claude + Ramaj both say so.
- F7 pass2 (Audit-1 defects 1–10) 2026-12-26: head `db3a1f8448`
  (backend `e399e25413`, screens `db3a1f8448`), pass-2 diff 8 files
  +917/−179, cumulative 15 files +2,302/−0. Fail-before server
  19/10, frontend 4/3. Flag gate before parse + generic JSON
  errors; migration shape truth/repair-or-refuse + ensure-once;
  corrupt rows fail by name; source lockout fixed atomic/reset;
  input ranges + 60-min lease-hold cap + panel empty≠0; remove
  requeues leased; canonical JSON; separate pagination + code
  expiry clear; walk log redaction; exact provenance.
  Tests server 29/29 touched 55/55 + 21/21, frontend 7/7
  siblings 29/29, lint server clean / FE 0 errors 1 named
  warning, scoped tsc alias-only, full owed CI. Walk exact-final
  TEST DB desktop+fresh390 22/22 (remove-leased + corrupt-head
  legs, DB-checked), flag-off malformed/oversized plain 404 +
  honest-off panel PASS, screenshots-pass2 01–06 PNG+WebP viewed
  04+06, log secrets 0. Patches f7 123,945 B / f7-pass2 80,905 B
  reverse-checked. Servers stopped, ports free, tree clean.
  Ready defects-only security re-audit; not generational, draft
  stays off, merge Claude + Ramaj only.
- F7 pass3 (Audit-2 defects 1–2) 2026-12-26: head `7adc0408f1`,
  pass-3 diff 2 files +162/−21, cumulative 15 files +2,443/−0.
  Fail-before server 29/2 (both new pins). Heartbeat legacy
  NULL/future/corrupt `leased_at` anchors bounded + persisted,
  far-future `lease_until` clamped to 60-min cap; machine lib
  re-reads row (status allowlist + key-hash match) in claim/
  complete/heartbeat, claim txn + final updates race-guarded.
  Tests server 31/31 touched 57/57 + 21/21, frontend 29/29
  (panel 7/7, no FE files changed), lint server clean / FE
  0 errors 1 named warning, full tsc owed CI. Walk exact-final
  TEST DB desktop+fresh390 18/18 (legacy-lease heartbeat anchor
  DB-checked, remove-then-claim 401 + requeue, pause-then-claim
  nothing), screenshots-pass3 01–04 PNG+WebP viewed 01+04, log
  secrets 0; first run walk-script assertion fixed + rerun clean.
  Patches f7 131,747 B / f7-pass3 12,817 B reverse-checked.
  Servers stopped, ports free, tree clean. Ready defects-only
  security re-audit; not generational, draft stays off, merge
  Claude + Ramaj only.
- Pass 4 (Audit-3 expired lease) 2026-12-26: head `34bb46550e`
  on pass-3 `7adc0408f1`, diff 2 files +102/−6, cumulative 15
  +2,539/−0. Fail-before server 31/1 (new pin), pass-after 32/32.
  Heartbeat at/after lease_until sweeps/requeues (attempt counted)
  + refuses lease_expired, never extends to hold cap; complete
  checks expiry before heartbeat, expired result not kept;
  just-before-expiry beat still extends + complete kept; SQL
  guards on still-live lease_until. Pass-2/3 pins now live-chain
  beats. Tests server 32/32 touched 58/58 + 21/21, frontend
  29/29 (panel 7/7, no FE files changed), lint server clean / FE
  0 errors 1 named warning, full tsc owed CI. Walk exact-final
  TEST DB desktop+fresh390 17/17 (expired heartbeat/complete
  lease_expired + requeued attempts 1→2 DB-checked, live beat
  extends, ledger requeued rows), screenshots-pass4 01–02
  PNG+WebP viewed both, log secrets 0; first run shot-scroll
  hardened + rerun clean. Patches f7 137,152 B / f7-pass4
  10,224 B reverse-checked. Servers stopped, ports free, tree
  clean. Ready defects-only security re-audit; not generational,
  draft stays off, merge Claude + Ramaj only.
- Pass 5 (Audit-4 attempts-cap copy) 2026-12-26: head `c277a7f8fc`
  on pass-4 `34bb46550e`, diff 2 files +105/−6, cumulative 15
  +2,638/−0. Fail-before server 32/1 (new pin), pass-after 33/33.
  Expired-lease refusal worded from post-sweep status: at cap
  heartbeat/complete say "used its attempts", never "queued
  again"; under cap unchanged; mixed/raced copy claims neither.
  Tests server 33/33 touched 59/59 + 21/21, frontend 29/29
  (panel 7/7, no FE files changed), lint server clean / FE
  0 errors 1 named warning, full tsc owed CI. Walk exact-final
  TEST DB desktop+fresh390 17/17 (cap heartbeat/complete failed
  attempts 3 DB-checked, under-cap queued again attempts 1,
  ledger failed×2 + requeued), screenshots-pass5 01–02
  PNG+WebP viewed both, log secrets 0. Patches f7 142,149 B /
  f7-pass5 7,021 B reverse-checked. Servers stopped, ports free,
  tree clean. Ready defects-only security re-audit; not
  generational, draft stays off, merge Claude + Ramaj only.
