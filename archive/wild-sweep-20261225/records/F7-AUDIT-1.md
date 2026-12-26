# F7 AUDIT 1 — Shared computers (draft, stays off)

Independent security audit, 2026-12-26. Builder did not grade.
Worktree clean at `1a71d9b708`, probes scratch only
(`f7-audit1-tmp/probe*.mjs`, workspace TMPDIR), no push/PR/merge/
deploy/Tailscale/deletion/machine contact. Money off, local held,
draft only — merge gate stands: Claude + Ramaj both say so.

## Verdict: trust the core — material Pass 2, then archive.
## Not generational yet; nothing HIGH, no cross-owner leak, no exec path.

## Reruns exact

- Server shared-computers **20/20**; touched shared+town **46/46**,
  client-config+pod-jobs **21/21** (node --test, no-egress preload).
- Frontend panel **4/4**; panel+WorldPhysics+TownSquare **26/26**.
- ESLint changed server clean; frontend 0 errors, panel 1
  set-state-in-effect warning as claimed (second warning in
  useClientConfig.ts:129 is pre-existing, untouched line).
- Diff 15 files +1,564/−0 exact, diff-check clean; `f7.patch`
  85,312 B sha256 `32dea20a…e3e7` reverse-apply OK; fail-before
  matches (lib absent). Live main `312a512727` unchanged and an
  ancestor; migration 561 free (main took 562).
- Greps clean: no stranger/marketplace/lend/pool hint, no money,
  no safe/certified/guaranteed claim (negations only), exec/echo
  appear only as refused kinds in tests. Pod-jobs untouched.
- Walk 15/15 ASSERT PASS in log; screenshots 02 (machine/job/
  ledger desktop) + 05 (flag-off honest) viewed, no clipping,
  prefix-only key, own-machines copy. Walk DB reconciles: 1 machine
  (TEST spare laptop, removed, prefix only), 2 jobs (done +
  queued), 7 events paired/queued/finished/paused/queued/resumed/
  removed, 1 code, 2 attempts. Flag-off routes 404 live as claimed
  for well-formed bodies (see defect 1 for malformed). Exact-final
  one-line polish not re-walked — named by builder, accepted.
  Full-app tsc owed CI; scoped alias-only as claimed.

## Held under adversarial probe (19 pass + races + routes)

- Flag exact-string only: `"1 "`, `" 1"`, `"true"`, `"01"`, `"yes"`,
  numeric/boolean all off; only `"1"` on (lib + client-config).
- Ask-first HIGH classify for pair-start/pause/resume/remove/
  enqueue; status not high. No generic press action exists.
- Pairing: wrong = expired = used byte-identical generic body,
  401; same code ×6 cross-process → exactly 1 machine, 5 generic
  refusals; code/key raw absent from DB (hash + prefix only).
- Cross-process caps hold: enqueue ×6 at 19/20 → exactly 20 queued;
  mint ×6 at 4/5 → exactly 5 codes; claim ×4 two machines one job →
  1 lease; complete ×4 same → 1 ok + 3 alreadyRecorded, 1 finished
  event; sweep ×4 expired → attempts 1, 1 requeued event. No raw
  SQLITE_BUSY throws observed.
- Auth: no-auth/wrong/lowercase-bearer/double-space/tab/raw-key all
  401 same body; GET claim 404; removed key 401 next call;
  cross-account status/remove/claim zero (suite + walk account B).
- Fixed list only: exec/echo/sha256/health/unknown kinds refused;
  extra/non-finite/missing request fields refused; result wrong
  shape/bad status/bad provenance/oversized refused + ledger
  (suite). Absurd PASS values with the real (public) kernel hash
  are kept labelled kernel-verified with note "Numbers are as
  reported by that computer" — honest labelling; result-trust
  strictness stays Claude's named seam, not a defect here.
- Source IP: router uses `req.ip`; server installs trusted-client-ip
  (forwarded headers honored only from loopback peer) before the
  mount, so a non-loopback peer cannot spoof its pairing bucket.

## Pass-2 defects (executed)

1. **Flag-off surface fingerprint + stack leak.** Router mounts
   `express.json` before the flag gate: flag OFF malformed JSON →
   400 HTML stack (file paths), oversized → 413, only well-formed
   bodies get the claimed 404 "surface does not exist". Flag ON
   malformed/oversized and any lib throw (defect 2 squats) likewise
   return Express HTML stack; no JSON error handler in router and
   no global 4-arg error handler in server.js to catch it. Fix:
   flag gate before body parse; router JSON error handler
   (400/413/500 generic, no stack) both flag states.
2. **Migration 561 shape truth.** `hasSharedSchema` checks column
   names + index names only. Executed: extra NOT NULL column,
   RAISE(ABORT) trigger, and CHECK(status<>'active') tables all
   report has=true and pairing throws raw constraint errors;
   view squat on table name has=false but ensure/pair throw
   "cannot modify … view"; non-unique index squatting
   `idx_shared_jobs_key` and a `shared_machines` without UNIQUE
   key_hash report has=true with unique semantics silently lost
   (idempotency/key uniqueness). Unlanded corrupt-shape only, but
   this is the security surface: has must tell the truth and
   ensure/pair must never throw raw — repair structurally
   (F6 lessons) or refuse generically. Also `ensureSharedSchema`
   (5 CREATE + pragmas + dup-key UPDATE scan + index creates)
   runs on every unauthenticated pair/auth call before rate/auth
   checks — write-lock/DoS surface flag-on; ensure once per
   process/db handle.
3. **Corrupt rows wedge or leak into claim.** A queued job with a
   non-listed kind at the head blocks every later job forever
   (claim returns null, never skips/fails it); corrupt
   `request_json` is claimed with `request: null` payload; a
   machine row with status `banana` authenticates and claims
   (auth blocks only `removed`). Fix: claim skips/fails corrupt
   kind/request rows by name (ledger), auth status allowlist
   active/paused only.
4. **Shared-source pairing lockout.** 10 failed attempts/hour per
   source hard-blocks a later *valid* code from the same source
   (executed: 9 fails + legit pair + 1 fail → next legit pair
   refused), success does not reset failures, and check-then-insert
   is outside a transaction (20 concurrent wrong → 11 attempt rows
   vs cap 10). Anyone sharing the victim's NAT/proxy bucket can
   DoS pairing for an hour. Fix: success resets source failures,
   cap check+insert atomic, and do not hard-block a valid code
   solely on source failures (per-code attempt cap / delay —
   entropy is the real brute-force stop; numbers Claude's seam).
5. **Checked inputs are type-only, unbounded.** Enqueue accepts
   rainMm −5 and 1e308, endTime 1e9 and −1, areaM2 0, ePa −1.
   A huge endTime is an own-machine run-forever job (heartbeat
   extends the lease indefinitely — executed 5 heartbeats/45 min,
   still leased). Panel empty numeric field queues 0
   (`Number('')`). Fix: named sane per-kind ranges at enqueue
   (refuse, not clamp), panel empty ≠ 0; lease-hold policy named
   for Claude if heartbeat extension stays unbounded.
6. **Remove does not requeue a leased job.** Removed machine's
   leased job stays `leased` until lease expiry (≤10 min) while
   the owner's other machine claims nothing — prompt: disappeared
   machine → job requeues. Fix: remove requeues its leased job at
   once (attempts unchanged or named), ledger event.
7. **Idempotency key-order sensitivity.** Same enqueue request with
   fields in different order under one key →
   `idempotency_key_reused`; double-complete with same result in
   different key order → `already_done` instead of idempotent
   alreadyRecorded. Canonicalize JSON for fingerprint/compare.
8. **Panel reachability + stale code.** Jobs list couples to the
   ledger limit: >20 jobs with ≤20 ledger entries are unreachable
   ("Showing 20 of N" with no show-more for jobs; the ledger
   button is the only expander). Pairing code stays displayed
   after expiry/use with no countdown or clearing. Fix separate
   jobs show-more; clear/expire the code display.
9. **Walk script logs secrets.** `f7/walk-run.log` prints the full
   TEST machine key and pairing code (machine removed after, TEST
   only — no live credential). Redact key/code in walk/assert
   logging so the pattern never carries to a real machine.
10. **Provenance shape not exact.** Extra provenance fields and a
    200 KB kernelHash string are kept and stored whole in
    `reported` (within the 256 KiB cap). Refuse extra provenance
    fields / bound kernelHash to hash shape like values exactness.

Trivial/seams not looped: code alphabet modulo bias (12 symbols/31
≈59 bits, bias negligible); bidi/control-adjacent machine names
accepted (U+202E; React-escaped, owner-only); attempt-row growth
under rotating sources (hourly prune on next attempt); timing
differences between refusal paths (bodies/status identical);
Claude seams — full security review + merge gate, result-trust/
recheck policy, job-set breadth, machine client packaging,
transport/TLS/hosting posture, rate-limit numbers, Kay unwalked
brains-offline, full tsc CI, F1/F6 runVersion acceleration unwired.

Pass 2 = defects 1–10, pins fail-before/pass-after, walk
flag-off-malformed + corrupt-head + remove-leased desktop+fresh390,
defects-only re-audit. Generational draft verdict → archive package
(F4 capped residual named in archive; F7 merge still Claude+Ramaj).
