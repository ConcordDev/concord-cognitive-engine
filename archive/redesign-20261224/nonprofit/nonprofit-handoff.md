# Handoff — Nonprofit · The Giving Tree (`redesign/nonprofit`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Nonprofit
- GitHub branch: `redesign/nonprofit` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `2044ef782f52c3c1c435cf7e9fa84fa43ea1a240`
- Base main: `8ad5588d22bdfac2f1eecb3b4f28bd99c5479576`
- Approved look: `~/workspace/lens-redesign/nonprofit/APPROVED-LOOK.md`
- Concept picture: `concept-givingtree.webp` in `~/workspace/lens-redesign/nonprofit/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/nonprofit-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/nonprofit/page.tsx` (M)
- `concord-frontend/components/nonprofit/GivingTree.tsx` (A)
- `concord-frontend/tests/nonprofit-givingtree.test.tsx` (A)
- `docs/lens-dossiers/nonprofit.md` (A)
- `server/domains/nonprofit.js` (M)
- `server/tests/nonprofit-givingtree-honesty.test.js` (A)
- `server/tests/nonprofit-set-007-009-012.test.js` (M)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/nonprofit-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Nonprofit — The Giving Tree (Tier 3) DONE local
- Branch `local/nonprofit-held-20261224`, head `2044ef782f52c3c1c435cf7e9fa84fa43ea1a240`, base/main `8ad5588d22bdfac2f1eecb3b4f28bd99c5479576` (main moved 14f742fcc → 8ad5588d2, PR #3381 visual batch, during build; commit cherry-picked clean onto latest main, affected server/frontend tests rerun, backend restarted on new base buildSha=2044ef782, exact-final walk rerun). Local only, no push/PR.
- 7 files: `server/domains/nonprofit.js` (+givingtree-board/grant-create/update/delete/export/import/calendar over the 50-macro substrate; grants were missing records, now real), `server/tests/nonprofit-givingtree-honesty.test.js` (4 pins), `server/tests/nonprofit-set-007-009-012.test.js` (009/012 re-pinned to Giving Tree shell + Gmail route), `components/nonprofit/GivingTree.tsx`, nonprofit page thin shell (old Overview/Workbench/Campaigns/Analysis/Explorer panels unmounted, records preserved), `tests/nonprofit-givingtree.test.tsx` (3), dossier created (none existed). No shared menu/top/Home/manifest/hooks; no new font.
- Approved Giving Tree Ramaj 2026-12-22 18:01 ET. Rooms Campaigns · Donors · Giving page · Grants · Volunteers · Receipts once; daylight cream/leaf-green/bark-brown, apricot sole primary, centre tree branch-per-campaign with aggregate canopy + verbatim leaf caption, payments-not-open banner, preview Give disabled neutral, no donor wall/leaderboard/faces.
- Depth/honesty: campaign/donor/page/event bases separate, may overlap, never summed (board basisNote + UI equations); primary donor segments mutually exclusive sum to donors, overlapping tags labelled, anonymous campaign gifts not donor records; retention rate null without prior-year recorded donors (never 0%/68%); donations/gifts/page gifts/team gifts record giving received elsewhere only, unpublished page refuses gift records, public page acceptsOnlinePayments false + no donor identities; pledge installments offline recorded-manually, card/processor refused pinned; comm sent only on Gmail acceptance else not_sent reason + comm log, ack flips only on accepted thank-you, fake-queued send-acknowledgment unsurfaced; receipts/annual no tax-treatment representation; grants due-state words/deliverables/metrics/reporting bench; ProPublica search+EIN sourced IRS 990 or plain sanitised (walk got sourced filings); volunteers role sign-ups/shifts/logged hours reconcile, hours never cash, dollar-value estimate not shown; pace projection guarded (needs ≥1 day history + deadline, walk caught $1.7B young-campaign projection); deletes arm/confirm with basis consequences; export provenance donor-contact private warning, import natural-key dedupe.
- Proof exact-final populated TEST walk **24/24** `tree9346063` on cherry-picked base after second polish (canopy distribution/leaf ellipses, viewport evidence shots): empty honest sapling no A. Rivera/1,284/68% → campaign $250+$50=$300/30% → pace guard → Ana+prospect, $100 linked gift campaign $400 vs donor basis apart, segments 2/2, retention no basis → pledge $20 offline installment $120 no charge → comm preview + not-sent no-email ack pending → event/team/$75 aggregate no rank → page draft/preview disabled/publish/public payments-off/$25 recorded → grant due-soon deliverables 2/2 bench Calendar confirmed+deduped → ProPublica sourced → volunteer shift Calendar deduped 3hrs role aggregate match 100% stated inputs → receipt queue axes reconcile, sweep 0 sent/1 not sent, receipt+annual downloads verified $120/2 gifts/no tax claim → export 4,662 bytes verified → import deduped counts unchanged → fresh-load true-390 every room overflow 0 → zero page errors. Earlier walk failures fixed/disclosed: grant deliverable label-vs-name shape, flat bench dispatch shapes (volunteerMatch/donorRetention), deliverable checkbox async state, comm kind wording.
- Tests: server **99/99** across 6 nonprofit suites (4 new pins + parity/set/depth); frontend **84/84** across 7 suites (3 new + explorer/honesty/coverage/delete-confirm/a11y/slice-b6); ESLint touched 0 errors/7 warnings; full typecheck not claimed.
- Held/unbuilt: manifest/Home label, concept binary for PR, giving-page Recurring/Anonymous/Peer-to-peer toggles (no such page-record fields, no fake switches), old panels unmounted records preserved, send-acknowledgment + ranked p2p-leaderboard unsurfaced by design, artifact history/deadline/impact benches + dashboard double-count recurring figure board-covered/not presented, amounts no currency field shown as recorded, comm success needs linked Gmail, export >~10k input cap for very large trees. Calendar (grant+shift confirmed+deduped) + Files (export/receipt/annual downloads verified, import deduped) counted; Messages link-only, Events peer-to-peer internal.
- Evidence: `~/workspace/nonprofit-build/screenshots/00-concept-vs-build.png` + 01–09 + concept, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-final.log`, `server-tests.log`, `frontend-tests.log`.
- Count basis 50 incl. Restaurant: done 26, remaining 24 of 50 (Tier 1: 0, Tier 3: 24), next Agriculture after quality checkpoint 5. Not ready: later push choice after Home/stack, Ramaj merge/deploy, independent live second walk desktop + fresh 390.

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

Title: `Nonprofit: The Giving Tree (held redesign, money off)`

Body outline:
- One app: Nonprofit redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
