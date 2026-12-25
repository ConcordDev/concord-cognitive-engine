# Handoff — Government · The Town Clerk's Vault (`redesign/government`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Government
- GitHub branch: `redesign/government` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `9c12bfa164ec1898a347e3f54a77668668a8d6d2`
- Base main: `14f742fcc768e21c6406325d00f9f91c5c419094`
- Approved look: `~/workspace/lens-redesign/government/APPROVED-LOOK.md`
- Concept picture: `concept-townclerkvault.webp` in `~/workspace/lens-redesign/government/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/government-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/government/page.tsx` (M)
- `concord-frontend/components/government/TownClerkVault.tsx` (A)
- `concord-frontend/tests/government-vault.test.tsx` (A)
- `docs/lens-dossiers/government.md` (M)
- `server/domains/government.js` (M)
- `server/tests/government-vault-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/government-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Government — The Town Clerk's Vault (Tier 3) DONE local
- Branch `local/government-held-20261224`, head `9c12bfa164ec1898a347e3f54a77668668a8d6d2`, base/main `14f742fcc768e21c6406325d00f9f91c5c419094` (ls-remote verified before commit, unmoved). Local only, no push/PR.
- 6 files: `server/domains/government.js` (+vault-board/export/import/calendar over the existing 82-macro substrate; sanitized sections strip contact/DOB/payment secrets; register stamps derive from record status), `server/tests/government-vault-honesty.test.js` (4 pins), `components/government/TownClerkVault.tsx`, government page thin shell (25+ old panels unmounted, records preserved), `tests/government-vault.test.tsx` (3), dossier §8 appended preserving audit. No shared menu/top/Home/manifest/hooks; no new font (existing serif/sans/mono stacks).
- Approved: Town Clerk Vault Ramaj 2026-12-22 11:32 ET (picked B over Permit Counter). Rooms Oversight · Congress · 311/Permits · Case Files · Open Data once, default Case Files; archival paper/limestone, vault-green spines with gilt labels, brass index tabs, deep civic green sole action, red only overdue/failed flags. Bound register spread: index of record books with counts + one search left, ruled case register right with short mono record numbers (SR-/PMT-/FOIA-/INSP-/MTG-/DOC-), stamp chips Received/In review/Waiting on you/Closed, queue bar, selected entry brass edge, pagination Showing X–Y of Z. Sandbox banner verbatim + SANDBOX stamp + LOGGED practice-copy stamp; Next step sole green Prepare my 311 request with review/send-it-yourself note; right rail Oversight snapshot/Congress tracker/Open Data from real practice counts, source labelled.
- Depth/honesty: practice space, nothing filed with any agency — 311 prepare-only (routing auto-assign, status/assign/delete, departments/routing rules), permit desk apply/offline-fee-record (no card charged)/approve/issue/deny-with-reason/cancel, inspections schedule/pass/fail with past-date overdue flag agreeing with In review stamp (pinned), fines record-only payments not open, FOIA drafts not sent, town assets + maintenance, advocacy recorded sends nothing, meetings agenda/minutes, voter practice record masked (name/address/DOB never on board/export, do-not-enter-real warning, withdraw), documents publish + typed practice signature fingerprint not legal e-signature, notifications in-vault + subscription preference only (vault sends no email/SMS). Queue stamps sum to register total, closed-this-week labelled subset, counts/books reconcile, isolation + anon empty pinned. External Congress.gov representatives/bills, USAspending federal budget, NWS alerts, Google Civic elections/polling, data.gov datasets/ingest: sourced with source label or plain unavailable — operator-key and unreachable states named, env-var names/private IPs/raw upstream errors never echoed (plainExternalError). Export compact records-only practice copy, contact/DOB/payment secrets stripped; import natural-key dedupe, same file added 0.
- Proof: exact-final populated TEST walk 27/27 (`vault75077060` first exact-final, rewalked 27/27 `vault57663201` after a11y checkbox + Link footer fix: empty honest register no invented HR 4821/318/sync claims → department + routing → 311 pothole auto-assigned practice-only → noise needs-more-info Waiting → permit Waiting→offline fee→approve→issue → past inspection overdue flag In review → fail Closed flag → fine payments-off → FOIA draft not sent → asset maintenance → budget/alerts plain unavailable sanitised → advocacy sends nothing → meeting minutes → Calendar hearing confirmed+deduped → reps/bills/elections plain unavailable → voter practice masked + withdrawn → datasets plain unavailable → document signed fingerprint → export 4,247 bytes content-verified secrets stripped register 8 → import same file deduped → register queue reconciles 8, pagination 1–7/8–8 of 8, search filters one → fresh-load true-390 every room overflow 0 → zero page errors). Server 91/91 across 11 government suites (4 new pins); frontend 25/25 across 7 government suites (3 new; forms-a11y scan caught unlabeled checkbox, fixed); ESLint touched 0 errors/37 warnings; full typecheck not claimed.
- Critique/polish fixes: signed-out board stuck on Opening sheet → honest empty register; NWS fallback leaked private-IP hostname → plain-mapped external errors, unavailable text brass (red reserved); export derived-register pretty-print pushed import past input limits → compact records-only; raw mtg_/doc_/foia_/insp_ ids wrapped → short record numbers, titles wrap. Concept nits not reproduced: wordmark/crest, garbled avatar, invented dates/addresses/bill numbers/counts/Version 0.9, Last synced/nothing-leaves-browser/3-minutes claims, 68-vs-318 count disagreement, duplicate search, overdue/stamp disagreement.
- Held/unbuilt: manifest/Home + approved fonts, concept binary for PR, online payment checkout/intent/confirm/refund unsurfaced (money off, ledger read-only), pin-drop map, old case-file artifact registers + bench calculators unsurfaced named records preserved, notification sending not claimed; external success paths for Congress.gov/Google Civic/data.gov not live-proven from VM (operator keys absent, plain unavailable walked), USAspending timed out plainly, NWS unreachable plainly. Calendar (hearing confirmed+deduped) + Files (export download verified) counted; Council/Wallet/Local link-only labelled.
- Evidence: `~/workspace/government-build/screenshots/00-concept-vs-build.png` + 01–08 + concept, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-final.log`.
- Count basis 50 incl. Restaurant: done 23, remaining 27 of 50 (Tier 1: 0, Tier 3: 27), next Database. Quality checkpoint 5 after Database/Security/Nonprofit, before Agriculture. Not ready: later push choice after Home/stack, Ramaj merge/deploy, independent live second walk desktop + fresh 390.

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

Title: `Government: The Town Clerk's Vault (held redesign, money off)`

Body outline:
- One app: Government redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
