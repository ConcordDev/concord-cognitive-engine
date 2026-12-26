# F7 AUDIT 2 — Shared computers Pass 2 (draft, stays off)

Independent security re-audit, 2026-12-26. Builder did not grade.
Worktree clean at `db3a1f8448`, probes scratch only
(`f7-audit2-tmp/probe.mjs`, `child.mjs`, workspace TMPDIR), no
push/PR/merge/deploy/Tailscale/deletion/machine contact. Money
off, local held, draft only — merge gate stands: Claude + Ramaj
both say so.

## Verdict: trust it — small Pass 3, then archive.
## Not quite generational yet; nothing HIGH, no cross-owner leak, no exec path.

## Reruns exact

- Server shared+town+client-config+pod-jobs **76/76** in one run
  (55 + 21 as claimed; shared alone 29 in that basis).
- Frontend panel+WorldPhysics+TownSquare **29/29** (panel 7).
- ESLint changed server clean; frontend 0 errors, 1 named
  set-state-in-effect warning as claimed.
- Cumulative diff 15 files +2,302/−0, pass-2 diff 8 files
  +917/−179 exact, diff-check clean; `f7.patch` 123,945 B sha256
  `36282b9d…babd`, `f7-pass2.patch` 80,905 B sha256 `de4f46af…ce5`,
  both reverse-apply OK. Fail-before server 19 pass/10 fail,
  frontend 4 pass/3 fail match logs.
- Live main `312a512727` unchanged (ls-remote) and ancestor;
  migration 561 in tree, main's 562 present, no collision.
- Greps clean: no stranger/marketplace/lend/pool hint in lib/
  routes/panel/docs. Walk 22/22 ASSERT PASS in pass-2 log,
  flag-off malformed + oversized plain 404 PASS; screenshots 04
  (removed + second machine, prefix-only, own-machines copy) and
  06 (phone) viewed, no clipping. Pass-2 walk log/JSON contain
  no pairing-code or machine-key pattern (redaction holds).
- Scoped tsc alias-only as claimed; full-app tsc owed CI.

## Audit-1 defects closed, re-executed

Independent probe **55 pass / 2 fail**, both fails the Pass-3
address below; cross-process child probe separate.

1. Flag gate before parse: OFF malformed + oversized → plain 404,
   no stack/HTML; ON malformed 400 `bad_json`, oversized 413
   `body_too_large`, bad key 401 generic; hostile view-squat DB
   pair → generic 401, no stack/paths.
2. Migration shape truth: extra NOT NULL (defaulted), trigger,
   CHECK table, view squat, non-unique index squat, temp squat,
   extra unique, extra index — pairStart never throws raw; each
   either works or refuses `shared_computers_unavailable`.
   Post-cache hostile trigger on the same handle (schema_version
   fingerprint) → generic unavailable, no raw throw. Ensure DDL
   once per handle per fingerprint as claimed.
3. Corrupt rows: exec-kind head + unparseable request + out-of-
   range request all fail `shared_job_corrupt` with ledger, good
   job behind them claimed; status `banana` with the real key
   authenticates nothing.
4. Lockout: 15 wrong from one source → attempt rows capped at
   exactly 10, valid code from the same source still pairs,
   success resets failures to 0. Cross-process: same code ×6 →
   exactly 1 machine; 20 concurrent wrong → per-source rows stay
   capped (15 total = 5 same-code-race source + 10 wrong source),
   no raw busy throws, generic refusals byte-identical.
5. Ranges at boundaries: rainMm −0.1/1000.1 refused, 0/1000 kept;
   endTime 0/121 refused, 120 kept; areaM2 0 refused; ePa 1e13
   kept, 1e13+1 refused; forceN −1e9 kept. Heartbeat extends to
   exactly leased_at+60m and no further on a normal lease.
   (Corrupt leased_at is the Pass-3 defect.)
6. Remove requeues leased job at once, attempts unchanged,
   removed key auth null, owner's other machine claims it.
7. Fingerprint + double-complete ignore key order (reordered
   request → alreadyQueued same job; reordered result →
   alreadyRecorded).
8. Jobs/ledger paginate separately: 25 jobs, page 2 (offset 20)
   returns 5 with jobsTotal 25 while ledger limit 5; clamp
   limit 9999→100, offset −5→0. Panel code countdown/clear at
   expiry in code + frontend pins (suite).
9. Walk-log redaction verified by pattern grep (above).
10. Provenance exact: extra field refused, 200 KB kernelHash
    refused, valid-hex mismatch kept labelled unverified
    (kernelVerified false).
- Fresh: cross-owner claim zero, cross-owner complete
  `not_found`; flag exact-`"1"` and ask-first pins green in suite.

## Pass-3 defects (executed)

1. **Heartbeat hold cap bypassed by corrupt/legacy `leased_at`.**
   The 60-minute total-hold cap anchors on `leased_at`, but a
   leased row with `leased_at` NULL (every lease taken before
   pass 2 added the column) treats each heartbeat as hold start:
   beats at +64/+70/+80m pushed `lease_until` to +90m — extends
   indefinitely, the exact run-forever shape defect 5 named. A
   far-future `leased_at` does the same (beats at +84/+90m →
   lease_until +100m, cap a year out). Fix structurally: anchor
   missing/non-finite/future `leased_at` to something bounded
   (e.g. stamp `leased_at = lease_until − LEASE_MS` on first
   heartbeat, or clamp hold start to ≤ now and persist it), pin
   null + future shapes, converge to a hard cap.
2. **Machine-side lib calls trust the caller's machine object.**
   `machineClaim`/`machineComplete`/`machineHeartbeat` check only
   the passed object's status — they never re-read the row or the
   flag. Executed: claim with a pre-removal machine object after
   the owner removed it still leases the job. The HTTP router
   re-authenticates per call, so the live window is the
   auth→claim race inside one request; but "removed stops at
   once" should not depend on caller discipline. Fix: re-read
   the machine row (status allowlist) inside claim/complete/
   heartbeat, pin stale-object-after-removal and after-pause.

Both are small, local, and canonical-path-safe today (router
re-auth + normal leases behave). No other material defect found.

Trivial/seams not looped: unlimited pairing attempts are recorded
only to the cap — brute-force stop is ~59-bit entropy + 10-minute
expiry, rate numbers Claude's seam; idempotency keys slice at 200
chars (collision only for keys differing past 200); attempt-row
growth under rotating sources; timing differences between refusal
paths; Claude seams — full security review + merge gate,
result-trust/recheck policy, job-set breadth, machine client
packaging, transport/TLS/hosting posture, rate/range/lease
numbers, Kay unwalked brains-offline, full tsc CI, F1/F6
runVersion acceleration unwired.

Pass 3 = defects 1–2 only, pins fail-before/pass-after, walk
remove-then-claim + legacy-lease heartbeat desktop+fresh390,
defects-only re-audit. Generational draft verdict → archive
package (F4 capped residual named in archive; F7 merge still
Claude+Ramaj).
