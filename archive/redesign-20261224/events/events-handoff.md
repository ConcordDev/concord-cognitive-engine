# Handoff — Events · The Box Office (`redesign/events`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Events
- GitHub branch: `redesign/events` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `8015cd26f1e9315a20447f3c5c75f7b7707484ac`
- Base main: `3f9ca16c1cf962a4d595775849ec293654db462a`
- Approved look: `~/workspace/lens-redesign/events/APPROVED-LOOK.md`
- Concept picture: `concept-boxoffice-v2.webp`, `concept-boxoffice.webp` in `~/workspace/lens-redesign/events/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/events-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/events/page.tsx` (M)
- `concord-frontend/components/events/BoxOffice.tsx` (A)
- `concord-frontend/tests/events-boxoffice.test.tsx` (A)
- `concord-frontend/tests/events-lens-states.test.tsx` (M)
- `docs/lens-dossiers/events.md` (A)
- `server/domains/events.js` (M)
- `server/tests/events-boxoffice-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/events-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Events — The Box Office (Tier 1) DONE local
- Branch local/events-held-20261224 head 8015cd26f1e9 base main 3f9ca16c1c (ls-remote verified before commit, unmoved)
- Files (7): server/domains/events.js (+box-* macros on existing events/registrations/tables/agenda/tasks/vendors/budget substrate), server/tests/events-boxoffice-honesty.test.js, concord-frontend/app/lenses/events/page.tsx (thin shell; workbench/host/planner/NASA panels unmounted do-not-rewire), components/events/BoxOffice.tsx, tests/events-boxoffice.test.tsx, tests/events-lens-states.test.tsx (rewritten to Box Office four-state contract), docs/lens-dossiers/events.md. No shared menu/top/Home/manifest/hooks; no new font.
- Walk 26/26 exact-final after second polish, populated TEST account: honest empty → event private draft → RSVP design toggles/theme/layout → run-of-show Doors/Ceremony derived ends = guest schedule → desktop+phone preview → guest RSVP refused while draft → make-public publish confirmed slug → attending/maybe/declined + capacity refusal records nothing → will-call counts/search +N/unique codes → host guest source-labelled → floor full-table refusal keeps seat, one guest one seat → door unknown/declined refusals stub untorn → stub tears on confirmed check-in → already-in refusal → back-office currency/budget 1200/1150/variance50/vendor/task/message draft not sent → Calendar confirmed+deduped → import 1/1 deduped/1 rejected → export content-verified (5 parties, expected4, checked1, no price/amount/payment), fresh-load true-390 all 7 rooms overflow 0, zero page errors. Evidence ~/workspace/events-build/screenshots/ 00 side-by-side, 01–09; CONCEPT-CRITIQUE.md; walk-final.log; export-download.json.
- Tests: server 73/73 relevant (10 new box honesty + events parity/planning/create-validation/seat-assign/visibility/page); frontend 31/31 relevant (3 new boxoffice + 5 lens-states + 23 editor/past-date/registration/panels/workbench existing); eslint touched 0 errors/34 any-warnings. Full typecheck not claimed.
- Honesty: venues of all sorts, hosts design RSVPs; draft changes nothing guests see until publish confirmed, private publish needs explicit make-public; toggles govern plus-ones/meal/access collection, meal never preselected; same-email RSVP updates same party/code; capacity basis parties vs expected guests stated; stub tears only server-confirmed check-in, refusals plain/state unchanged; seating validated before mutation; back-office costs/vendors/tasks/message drafts recorded-only, revenue refused, nothing sent/paid/contacted; legacy prices/amounts stripped, records preserved; export warns guest emails included.
- Held: manifest label/tier/icon Home pass; concept picture binary for PR (concept-boxoffice-v2.webp); signed-out designed-RSVP rendering + anonymous RSVP allowlist on shared guest route; Atlas/Messages link-only (Calendar counted transfer).
- Unsurfaced/unbuilt named: ticket selling/prices/paid tiers/revenue/settlement, blast sending, NASA feed, venue/vendor marketplace/booking, drawn map, QR scanning, waitlist, photo upload, multi-day agenda, guest self-service change/cancel links.
- Remaining after Events: 47 of 50 (Tier 1: 14, Tier 3: 33). Next: Language.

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

Title: `Events: The Box Office (held redesign, money off)`

Body outline:
- One app: Events redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
