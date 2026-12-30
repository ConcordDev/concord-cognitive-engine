# Handoff — Mine · The Long Section (`redesign/mine`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until maintainer merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Record only.

- Lens: Mine
- GitHub branch: `redesign/mine` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `d8f6596d0729da2872394cb176130e53496a0fa3`
- Base main: `1cabdedf5aed7d430184972efdde8999b6c49cfc`
- Approved look: `~/workspace/lens-redesign/mine/APPROVED-LOOK.md`
- Concept picture: `concept-longsection.webp` in `~/workspace/lens-redesign/mine/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/mine-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/mining/page.tsx` (M)
- `concord-frontend/components/mining/LongSection.tsx` (A)
- `concord-frontend/tests/mining-longsection.test.tsx` (A)
- `concord-frontend/tests/mining-mobile-layout.test.tsx` (M)
- `docs/lens-dossiers/mining.md` (A)
- `server/domains/mining.js` (M)
- `server/tests/mining-longsection-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/mine-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Mine — The Long Section (Tier 3) DONE local
- Branch `local/mine-held-20261224`, head recorded in git log at commit, base/main `1cabdedf5aed7d430184972efdde8999b6c49cfc` (ls-remote verified before commit, unmoved). Local only, no push/PR. Route/domain is mining.
- 7 files: `server/domains/mining.js` (+section-board/export/import/calendar over sites/drillholes/compliance/reclamation/schedules/equipment/IDW block-model), `server/tests/mining-longsection-honesty.test.js` (5 pins), `components/mining/LongSection.tsx` (MSHA lookup stays mounted in Safety/Permits), mining page thin shell (old geology/plan/fleet/GIS/environmental/calcs workbenches unmounted, records preserved), `tests/mining-longsection.test.tsx`, mobile-layout contract rewritten to Long Section rooms/no floating CTA, dossier created 8 sections. No shared menu/top/Home/manifest/hooks; no new font.
- Approved: Long Section maintainer 2026-12-22 08:56 ET (header said pending, final line approval governs). Rooms Sites · Sections · Drilling · Production · Safety/Permits once; drafting-linen/sepia/graphite, malachite sole action. Trace extends only by saved interval banded by recorded grade, dashed planned-depth tail distinct; estimate IDW blocks hatched+labelled never solid/drilled, deduped by section cell at 50% hatch after critique; selection site+hole derived once server-side; ruler ticks strictly increasing metric; weighted grade length-weighted logged-only basis stated; gaps/overlaps/beyond-total-depth/unlogged tail named; production tonnes operator-recorded not weighed; schedule capacity arithmetic with 12h×2×80% assumptions stated, feasible = window arithmetic; equipment service-due/utilization derived; safety counts from records, no rating without hours+sourced benchmark, incident recording reports to nobody, permit record not a permit, overdue derived, reclamation percent from acres clamped; MSHA external labelled.
- Proof: exact-final populated TEST walk 20/20 after hatch polish (`mine59930466`: empty section honest → site Ridge TEST 1200t recorded → collar DH-01 trace not drilled → interval 0–10 saved → interval 20–30 fresh ore → section 2% weighted + gap 10–20 + hatched estimate + selected agrees → DH-02 selection agrees no intervals → reselect DH-01 → production basis → schedule saved plan arithmetic → equipment service due → Calendar shift plan confirmed+deduped → incident serious reports to nobody → permit violation+overdue → reclamation 10/40 25% → MSHA labelled → export content-verified intervals → import deduped); fresh-load true-390 every room overflow 0; server 39/39 across 5 mining suites (5 new pins); frontend 10/10 across 4 suites; ESLint touched 0 errors/24 warnings; zero page errors; full typecheck not claimed.
- Critique/polish: estimate duplicate-projection rectangle deduped/opacity, dipping strata, label halo. Concept nits not reproduced: wordmark, Kennecott/Mercer/avatar/dates/grades, DH-15 duplicate + selection disagreement, garbled ruler/label, v2.4 all-changes-saved, locale units.
- Held/unbuilt: manifest/Home, concept binary, pit optimisation/design, grade-tonnage, reserve practice estimate (never JORC/NI 43-101), GIS, quick calculators incl. blast design (qualified blaster), 3D model (2D collar-X/dip projection stated), weighed production. Calendar + Files counted; ConKay/Marketplace/Local link-only labelled.
- Evidence: `~/workspace/mine-build/screenshots/00-concept-vs-build.png` + 01–07 + concept, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-final.log`.
- Count basis 50 incl. Restaurant: done 18, remaining 32 of 50 (Tier 1: 0, Tier 3: 32), next Sky. Quality checkpoint 4 after Sky/Ocean/Council, before Analytics. Not ready: later push choice after Home/stack, maintainer merge/deploy, independent live second walk desktop + fresh 390.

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

Title: `Mine: The Long Section (held redesign, record only)`

Body outline:
- One app: Mine redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
