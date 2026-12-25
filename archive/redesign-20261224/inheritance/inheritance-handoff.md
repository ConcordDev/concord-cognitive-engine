# Handoff — Inheritance (`redesign/inheritance`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Inheritance
- GitHub branch: `redesign/inheritance` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `8703212ad738cb2f4eac25d8c26dcd5c44e7b369`
- Base main: `7472cfa9f007aab1ec27c01720230db92d25e915`
- Approved look: `~/workspace/lens-redesign/inheritance/APPROVED-LOOK.md`
- Concept picture: `concept-estatebox.webp` in `~/workspace/lens-redesign/inheritance/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/inheritance-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/inheritance/page.tsx` (M)
- `concord-frontend/components/inheritance/EstateBox.tsx` (A)
- `concord-frontend/tests/inheritance-estatebox.test.tsx` (A)
- `concord-frontend/tests/inheritance-lens-states.test.tsx` (M)
- `docs/lens-dossiers/inheritance.md` (M)
- `server/domains/inheritance.js` (M)
- `server/tests/inheritance-estatebox-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/inheritance-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

Pre-queue held build (before the 2026-12-24 overnight queue). Full build record is in the lens dossier on this branch and the evidence folder `~/workspace/inheritance-build/`; overnight log section does not exist for this lens.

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

Title: `Inheritance: redesign (held redesign, money off)`

Body outline:
- One app: Inheritance redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
