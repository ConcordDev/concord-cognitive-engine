# Handoff — Restaurant · The Pass (`redesign/restaurant`)

> **Finished 2026-12-24.** Everything below is the first draft's record. What is there now, and what is
> still unbuilt, is in `docs/lens-dossiers/restaurant.md`. To work on it: the actions are `food.pass-*`
> in `server/lib/restaurant-pass.js`, the rooms are in `concord-frontend/components/restaurant/pass/`,
> and the no-account sample is `server/lib/restaurant-sample.js`. Money stays off.

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Restaurant
- GitHub branch: `redesign/restaurant` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `9acfc07800377ac51c97efc148cf147b1b5b3095`
- Base main: `3f9ca16c1cf962a4d595775849ec293654db462a`
- Approved look: `~/workspace/lens-redesign/restaurant/APPROVED-LOOK.md`
- Concept picture: `concept-pass.webp` in `~/workspace/lens-redesign/restaurant/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/restaurant-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/restaurant/page.tsx` (A)
- `concord-frontend/components/restaurant/ThePass.tsx` (A)
- `concord-frontend/tests/restaurant-pass.test.tsx` (A)
- `docs/lens-dossiers/restaurant.md` (A)
- `server/domains/food.js` (M)
- `server/tests/restaurant-pass-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/restaurant-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Restaurant — The Pass (Tier 1 #4) DONE local
- Branch local/restaurant-held-20261224 head 9acfc0780037 base main 3f9ca16c1c (ls-remote verified before commit, unmoved)
- Files (6): server/domains/food.js (+pass-* macros), server/tests/restaurant-pass-honesty.test.js, concord-frontend/app/lenses/restaurant/page.tsx, components/restaurant/ThePass.tsx, tests/restaurant-pass.test.tsx, docs/lens-dossiers/restaurant.md. No shared menu/top/Home/manifest/hooks; no new font.
- Walk 24/24 exact-final TEST populated (dish cost/allergens → booking requested→accept→Calendar confirmed+deduped→seat spike→complete→prep scaled/spike→PO par/recorded-sent/receive spike→waste/temp→schedule labour→review/reply spike→guest request→export verified→import dedupe→rail search), fresh-load 390 all 7 rooms overflow 0, zero page errors. Evidence ~/workspace/restaurant-build/screenshots/ 00 side-by-side, 01–10; CONCEPT-CRITIQUE.md; walk-final.log.
- Tests: server 89/89 (12 new honesty + food parity/step1/step4-6 + restaurant/combo existing); frontend 8/8 (4 new + food-counter-tonight); eslint touched 0 errors/61 any-warnings. Full typecheck not claimed.
- Held: manifest entry /lenses/restaurant for Home pass; concept picture binary for PR (concept-pass.webp in approved-looks package); Food footer RestaurantTools retirement after ship.
- Unsurfaced/unbuilt named: payments/POS/delivery, signed-out public page, photo uploads, directory/rankings/tips/check-ins/collections/brewery, staff roles, supplier/guest messaging, copy-last-week.
- Remaining after Restaurant: 49 of 50 (Tier 1: 16, Tier 3: 33).

## Rebase instruction

Rebase/cherry-pick this branch onto latest main before opening the
PR (base above may have moved). Preserve both sides on conflicts;
watch shared manifest/Home, `server/domains/index.js` registrations,
and overlapping domain files named in the build record. Re-run the
lens server/frontend tests and a live walk of affected rooms after
rebase. Held for Claude/Home pass: manifest label/tier/icon, fonts,
shared hooks, old-panel deletions named in the build record, and
the known-gaps/unbuilt list there — carry that list into the PR body.

## Draft PR

Title: `Restaurant: The Pass (held redesign, money off)`

Body outline:
- One app: Restaurant redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
