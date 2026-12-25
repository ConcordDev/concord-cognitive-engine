# Handoff — Lock · The Key Cabinet (`redesign/lock`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Lock
- GitHub branch: `redesign/lock` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `bcffeeb44a8582d591461c057201a610741c2496`
- Base main: `8b5226fda446e90a476074b10e2d14b4ab735aab`
- Approved look: `~/workspace/lens-redesign/lock/APPROVED-LOOK.md`
- Concept picture: `concept-keycabinet.webp` in `~/workspace/lens-redesign/lock/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/lock-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/lock/page.tsx` (M)
- `concord-frontend/components/lock/KeyCabinetBoard.tsx` (A)
- `concord-frontend/tests/lock-key-cabinet-board.test.tsx` (A)
- `concord-frontend/tests/lock-lens-enforcement-feed.test.tsx` (M)
- `concord-frontend/tests/lock-lens-status-error.test.tsx` (M)
- `docs/lens-dossiers/lock.md` (M)
- `server/domains/lock.js` (M)
- `server/tests/lock-keycabinet-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/lock-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Lock — The Key Cabinet (2026-12-24)
- Branch `local/lock-held-20261224`, head `bcffeeb44a8582d591461c057201a610741c2496`, base/main `8b5226fda446e90a476074b10e2d14b4ab735aab` (ls-remote rechecked before commit, unmoved). Local only, no push/PR/merge/deploy.
- Approved Ramaj 2026-12-22 12:49 ET. Rooms Devices · Keys · Sessions · Recovery · Audit. 8 files: lock page thin shell (room hotkeys 1–5, DepthBadge/LiveIndicator/alerts/DTU preserved), `KeyCabinetBoard.tsx` 1,185 lines, board test, 2 existing page tests updated to enter via Audit (assertions preserved), domain, honesty test, dossier rewritten 8 sections. Preserved mounted in Audit: SovereigntyPanel, LockProfiler, SecurityRepos — nothing dropped.
- Substrate wired live, no fake registry: Concord Local devices/pair/revoke, current account, masked API keys + revoke, 2FA/recovery status, recorded lock trace. Server additions `cabinet-summary/export/import/to-docs`; basis on deadlock/contention (now recorded-trace fallback)/fairness/ordering/hotspot/blame/timeline/Amdahl. Unsurfaced named: Concord Local approvals/policy/bindings/packs/classroom/orgs/root actions (warnings read-only), owner/admin auth audit-log, workflow sessions domain (not sign-in sessions), Security lens.
- Honesty: counts reconcile total = online + paused + offline + revoked on stated basis, last-checked timestamp, stale labelled, no "all systems normal"/invented people/devices/regions; turned tag only registry server-confirmed online; pairing code masked until reveal, device tokens/API key values/passwords/TOTP/recovery codes never rendered/exported/logged/screenshotted; no per-device auth-session list invented — revoke-all account-wide arm/confirm, devices/keys unaffected stated; recovery status/count only; grant paths not printed; trace analyses snapshot-of-recorded basis; unavailable/refused sources plain with nothing shown in place.
- Ecosystem: Docs audit snapshot counted transfer — trace counts + no-secrets/account-wide caveats via existing dispatch, verified receiving blocks, deduped by title. Concord Local/Wallet/Council link-only labelled not counted; export/import trace JSON content-verified/deduped, wrong kind refused.
- Proof exact-final populated TEST walk **16/16** `lock70296397`, errors=[] — empty cabinet rooms once → masked pairing → real TEST daemon claim/heartbeat inside browser (code/token withheld from evidence; body-token attempt refused 401 first run, header auth proved) → turned tag + grants → keys masked/none → sessions missing-list + revoke-all arm/cancel → recovery off count-only → recorded trace deadlock cycle basis → audit slots preserved → Docs send+dedupe+receiving verified → export no secret fields → import deduped → search reconciles → device revoke real → fresh-load true-390 all 5 rooms overflow 0, desktop+mobile inspected → revoke-all real, `/api/auth/me` 401 → re-login, revoked tag persisted.
- Tests: server **55/55**, 14 suites (key-cabinet honesty 10, first 0/10; deadlock/delete/parity/update/export/fairness/timeline); frontend **13/13**, 6 files (board 5 + status-error/enforcement/profiler/event-edit/repos; board 5/5 rerun after polish, full log preserved); ESLint 0 errors/1 warning (load effect); full typecheck not claimed.
- Held/unsurfaced: manifest/Home/concept binary; no per-device session substrate; API-key creation/rotation + 2FA enrol/regenerate link-only by design; preserved panels dark re-skin held; SecurityRepos external-answer second walk owed. Evidence `~/workspace/lock-build/` screenshots 00 side-by-side + 01–10 + concept + export.json, CONCEPT-CRITIQUE.md, walk.mjs/log, pins/server/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390.
- Count basis 50 builds incl Restaurant: **43 of 50 done, 7 remaining**. Next: **Platform**. Quality checkpoint 9 due after Expedition, before Ledger.

## Rebase instruction

Snapshot warning: this GitHub branch was pushed as a file snapshot
onto then-current main, carrying lens-head file contents. If main
touched any of the same files after the lens base above, the PR
diff may show reversions of main changes in those files — check
each changed file against current main and preserve main's newer
work where it does not conflict with the redesign intent.
Rebase/cherry-pick onto latest main before opening the PR (base
above may have moved). Preserve both sides on conflicts;
watch shared manifest/Home, `server/domains/index.js` registrations,
and overlapping domain files named in the build record. Re-run the
lens server/frontend tests and a live walk of affected rooms after
rebase. Held for Claude/Home pass: manifest label/tier/icon, fonts,
shared hooks, old-panel deletions named in the build record, and
the known-gaps/unbuilt list there — carry that list into the PR body.

## Draft PR

Title: `Lock: The Key Cabinet (held redesign, money off)`

Body outline:
- One app: Lock redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
