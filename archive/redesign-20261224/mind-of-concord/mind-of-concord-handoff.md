# Handoff — Mind of Concord · The Open Caseback (`redesign/mind-of-concord`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Mind of Concord
- GitHub branch: `redesign/mind-of-concord` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `d8db57d6a181ce669fc9544146d02dcd2f83ee6c`
- Base main: `8b5226fda446e90a476074b10e2d14b4ab735aab`
- Approved look: `~/workspace/lens-redesign/mind-of-concord/APPROVED-LOOK.md`
- Concept picture: `concept-opencaseback.webp` in `~/workspace/lens-redesign/mind-of-concord/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/mind-of-concord-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/mind-of-concord/page.tsx` (A)
- `concord-frontend/components/mind-of-concord/CasebackBoard.tsx` (A)
- `concord-frontend/tests/open-caseback-board.test.tsx` (A)
- `docs/lens-dossiers/mind-of-concord.md` (A)
- `server/domains/index.js` (M)
- `server/domains/mind-of-concord.js` (A)
- `server/tests/mind-of-concord-caseback-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/mind-of-concord-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Mind of Concord — The Open Caseback (2026-12-24)
- Branch `local/mind-of-concord-held-20261224`, head `d8db57d6a1`, base/main `8b5226fda446e90a476074b10e2d14b4ab735aab` (ls-remote rechecked before commit, unmoved). Local only, no push/PR/merge/deploy; branch-handoff pass next per Ramaj 2026-12-24 13:59 + 14:01 ET.
- Approved The Open Caseback Ramaj 2026-12-22 17:32 ET. Rooms Why · Learned · Understands · Council · Card · Bench. 7 files: new route page thin shell (hotkeys 1–6, DepthBadge/CrossLensRecents), `CasebackBoard.tsx` 1,021 lines (SVG movement, Geneva stripes, no gold), board test (4), new `server/domains/mind-of-concord.js`, `server/domains/index.js` +2 lines registration (minimal shared-hook exception, named — new domain cannot dispatch otherwise), honesty test (8 pins, pins-first red on missing domain), dossier created 8 sections. No shared menu/top/Home/manifest; no new font; money n/a.
- Substrate: no Mind of Concord route/domain/turn-trace store existed (`mind` is Cairn, untouched). New per-user inspection records: case-summary/turn-record/correction-store/council-record/case-export/case-import/card-to-docs. Brains status read live from /api/health checks.brains labelled. Unsurfaced named: cognitive-replay/understanding/cognition/metacognition/chat-agent/council-AI substrates not conflated, domains untouched; live chat spans do not auto-populate turns (future wiring named, never claimed as live feed).
- Honesty: wheel ticks only on recorded finish span, still empty, stopped failed with reason and no jewel; jewel only on finish span; trace spans server-logged in order; sources aggregate by kind reconcile, search count-of-total same recorded set (local filter after walk-caught race/param drop); learned/understands recorded coverage not comprehension score, totals reconcile; regulator one notch only when correction stored, derived from service lines clamped −4..+4, import cannot double-move; council dissent preserved, outcome as stated; model card what-it-is/is-not, not live feed/certainty. Concept inventions not reproduced: masthead/duplicate labels, invented ids/times/counts, two salmon primaries (one: Store correction), source-count contradiction, gold tones, unexplained regulator, watchmaker metaphor in card, unverified export chrome, photoreal claim.
- Ecosystem: Docs model card counted transfer verified receiving blocks (honest certificate, 1 recorded turn) deduped by title; Chat/Docs/Analytics/Council link-only; export download content-verified (kind, 2 turns/1 correction/1 council, provenance), import deduped regulator stable.
- Proof exact-final TEST walk **14/14** `watcher84735679`, errors=[] — empty still rooms once one salmon primary no jewel → record turn jewel/ticking/trace/sources 3 of 3 → source search 1 of 3 → correction regulator −1 → failed turn stopped no jewel → learned aggregate → understands coverage totals reconcile → council brains + dissent → bench service line/stopped list → Docs card verified/deduped → export verified → import deduped → ecosystem link-only → fresh-load true-390 all 6 rooms overflow 0, desktop+mobile inspected. Walk-caught fixes: source-search race guard then local same-set filter, topic form reset, plural grammar; VM restarted mid-walk (frontend cold compile), exact-final reran clean after recovery.
- Tests: server **38/38**, 7 suites (caseback honesty 8 + all-domain-parity + all-export-provider); frontend **4/4**; ESLint 0 errors/3 warnings; full typecheck not claimed.
- Held/unsurfaced: manifest/Home menu entry (new route, no menu yet)/concept binary; live chat span wiring future; adjacent cognition substrates unsurfaced; SVG illustration not photoreal/live internals. Evidence `~/workspace/mind-of-concord-build/` screenshots 00 side-by-side + 01–09 + concept + export.json, CONCEPT-CRITIQUE.md, walk.mjs/log, pins/server/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390.
- Count basis 50 builds incl Restaurant: **50 of 50 done, 0 remaining**. Queue complete. Next: final audit, then branch-handoff pass (one GitHub branch per product + handoff file per branch, no PRs, test-push Restaurant first, tap rule).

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

Title: `Mind of Concord: The Open Caseback (held redesign, money off)`

Body outline:
- One app: Mind of Concord redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
