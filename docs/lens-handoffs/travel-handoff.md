# Handoff — Travel · The Steamer Trunk (`redesign/travel`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Travel
- GitHub branch: `redesign/travel` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `7c0cc160cac1f51904ce68eb4a460055293fe347`
- Base main: `3f9ca16c1cf962a4d595775849ec293654db462a`
- Approved look: `~/workspace/lens-redesign/travel/APPROVED-LOOK.md`
- Concept picture: `concept-steamertrunk.webp` in `~/workspace/lens-redesign/travel/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/travel-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/travel/page.tsx` (M)
- `concord-frontend/components/travel/SteamerTrunk.tsx` (A)
- `concord-frontend/tests/travel-a11y-bundle.test.tsx` (M)
- `concord-frontend/tests/travel-trunk.test.tsx` (A)
- `docs/lens-dossiers/travel.md` (A)
- `server/domains/travel.js` (M)
- `server/tests/travel-trunk-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/travel-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Travel — The Steamer Trunk (Tier 1) DONE local
- Branch local/travel-held-20261224 head 7c0cc160cac1 base main 3f9ca16c1c (ls-remote verified before commit, unmoved)
- Files (7): server/domains/travel.js (+trunk-* macros on existing trips/itinerary/bookings/budgets/checklists/docs stores), server/tests/travel-trunk-honesty.test.js, concord-frontend/app/lenses/travel/page.tsx (thin shell; old TripIt/Hopper panels unmounted do-not-rewire), components/travel/SteamerTrunk.tsx, tests/travel-trunk.test.tsx, tests/travel-a11y-bundle.test.tsx (select count 15→19 for new named/floored selects), docs/lens-dossiers/travel.md. No shared menu/top/Home/manifest/hooks; no new font (system serif headings).
- Walk 22/22 exact-final after second polish, populated TEST account: honest empty → trip/companion → Calendar confirmed+deduped → failed confirmed save pastes nothing → flight label + hotel dashed not-pasted (one state) → day pins 1/3 match columns → passport masked/missing named → insurance gathered → pack suggestions unadded then 1/2 → budget no-currency→USD planned 1100/recorded 420/remaining 680 → sourced know note → confirm hotel no duplicate, budget 1020/80 → import 1/1 deduped/1 rejected named → label search → export download content-verified (provenance, offline-file note, masked paper, no full number/card fields), fresh-load true-390 new context all 7 rooms overflow 0, zero page errors. Evidence ~/workspace/travel-build/screenshots/ 00 side-by-side, 01–10; CONCEPT-CRITIQUE.md; walk-final.log; export-download.json.
- Tests: server 90/90 relevant (9 new trunk honesty + travel parity/junk/loyalty/saved-places/trip-dates/trips-parity); frontend 26/26 relevant travel suites (3 new trunk + a11y/CTA/edit-delete/menu/report/workspace-tabs); eslint touched 0 errors/30 any-warnings. Full typecheck not claimed.
- Honesty: Concord never sells tickets, no fares/buy/payment fields read or stored; label only on server-confirmed booking with code; direction must agree; delete record ≠ provider cancel; paper numbers masked in board/export, gathering ≠ verification; pack suggestions never auto-added; budget planned vs recorded with bookings-without-cost separate, currency operator-chosen; know facts source+date or refused; offline = downloaded file only; companions real roles only, not notified; legacy trips/bookings read through.
- Held: manifest label/tier/icon for Home pass; concept picture binary for PR (concept-steamertrunk.webp in approved-looks package); Atlas/Messages link-only labelled (Calendar is the counted transfer).
- Unsurfaced/unbuilt named: price watches/buy-wait, flight/hotel search+fares, inbox sync, loyalty, places/reviews, feed, saved places, sharing, live flight status/weather/country-visa-currency external claims, FX rates, drawn map (pins schematic), jet-lag/generated calculators, public page, document uploads/verification, companion invites/messaging.
- Remaining after Travel: 48 of 50 (Tier 1: 15, Tier 3: 33). Next: Events.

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

Title: `Travel: The Steamer Trunk (held redesign, money off)`

Body outline:
- One app: Travel redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
