# Handoff — Ethics · The Deliberation Table (`redesign/ethics`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Ethics
- GitHub branch: `redesign/ethics` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `709e4451682eabad6c4d3fcef0a596dbc2fb0538`
- Base main: `8b5226fda446e90a476074b10e2d14b4ab735aab`
- Approved look: `~/workspace/lens-redesign/ethics/APPROVED-LOOK.md`
- Concept picture: `concept-deliberationtable.webp` in `~/workspace/lens-redesign/ethics/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/ethics-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/ethics/page.tsx` (M)
- `concord-frontend/components/ethics/DeliberationTableBoard.tsx` (A)
- `concord-frontend/tests/ethics-deliberation-table.test.tsx` (A)
- `docs/lens-dossiers/ethics.md` (M)
- `server/domains/ethics.js` (M)
- `server/tests/ethics-deliberation-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/ethics-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Ethics — The Deliberation Table (Tier 3) DONE local
- Branch `local/ethics-held-20261224`, head `709e4451682eabad6c4d3fcef0a596dbc2fb0538`, base/main `8b5226fda446e90a476074b10e2d14b4ab735aab` (ls-remote verified before commit; main unmoved). Local only, no push/PR/merge/deploy; branch-handoff pass deferred until queue done per Ramaj 2026-12-24 14:01 ET.
- 6 files: `server/domains/ethics.js` (+table-board aggregate one count basis with stakeholder group arcs, verdict-to-docs dispatch dedupe, table-export/import, basis fields on frameworkAnalysis/biasDetection/biasChecklist), `server/tests/ethics-deliberation-honesty.test.js` (10 pins), `components/ethics/DeliberationTableBoard.tsx` (1,435 lines), ethics page thin shell replacing Chambers redirect (Chambers/Legal intake link kept visible in footer; DecisionToolkit/PhilosophyStack unmounted not deleted, same per-user ethicsLens records), `tests/ethics-deliberation-table.test.tsx` (4), dossier rewritten. No shared menu/top/Home/manifest/hooks; no new font; money off.
- Approved The Deliberation Table Ramaj 2026-12-22 12:16 ET. Rooms Dilemma · Stakeholders · Matrix · Review · Cases · Bias Audit once; warm paper, slate arcs, sole aubergine Record verdict, signature dissent kept visible + seal only after recorded verdict, simulated/practice labelled. Concept inventions not reproduced: breadcrumb wordmark/avatar/session/last-saved/version/plant/sidebar duplicating Cases+Audit, wrong percentages (2,400/2,644 as 72%) and non-proportional arcs (arcs ∝ stakeholder rows, denominator shown, missing group has no arc not a huge dashed zero), invented cases/dates/3-of-4 framework agreement (agreement = heuristic score spread, labelled).
- Depth/honesty: dilemma options stated benefit/harm, unscored option stays unscored no midpoint, per-framework reasoning formulas/keywords/act-vs-omission, recommendation highest composite heuristic only; four-framework check keyword/input basis, not a moral verdict/professional advice, quick-check input limitation shown; stakeholder map vulnerability-weighted harm raw vs weighted (−50 at vuln 80 → −90), option totals harmed/benefited/vulnerable-harmed, tie bestOption null; matrix weights normalised, blank cell refused in form never sent as 0, zero-weight/all-zero refused, tie winner null, breakdowns; bias checklist 10 items self-reported flagged share risk basis (unanswered = not flagged, untouched reads low by construction); disparity audit supplied decisions only, group rates with denominators, ratio 0.5 four-fifths FAILED, chi-square df=groups−1, flags disparity not intent/causation, small groups named, <10 and unrecognized outcomes refused by name; reviews own log no cross-account share, opinion by=caller perspective label only, dissent in tally/archive/Docs, seal only server-recorded verdict, decided refuses opinion/second verdict, archive dedupe by sourceReviewId; counts reviews=open+deliberating+decided, opinions/dissenting, analyses/unscored, maps/rows, matrices, checklists/flagged, cases reconcile; export provenance dissent+heuristics, import dedupe id never overwrite wrong-kind refused; isolation pinned. Walk-caught fix: verdict-to-docs sent Docs blocks as `content` while Docs block-add reads `text` — receiving page was empty; fixed to `text`, pin strengthened to real Docs contract, receiving page re-verified. Visual polish: empty-state words moved out from behind centre card, table constrained.
- Ecosystem: Docs counted transfer — decided verdict with dilemma/options/decision/tally/every opinion incl. dissent/provenance review id via existing dispatch, verified in receiving Docs page blocks, deduped by title second send. Council/Research/Analytics/Chambers-intake link-only labelled not counted; export/import JSON verified.
- Proof exact-final populated TEST walk **20/20** `table32620529`, errors=[] — empty honest rooms once/practice label/no seal/no invented cases/Chambers link → dilemma scored+unscored reasoning recommendation heuristic → four-framework basis → stakeholder map weighted harm + group denominators → round-table arcs proportional → matrix blank-cell refusal then normalised 50/25/25 totals 8/10 → bias checklist 2/10 risk 20% moderate basis → disparity 16/20 vs 8/20 ratio 0.5 FAILED + bad-outcome/<10 refusals → review approve+reject dissent deliberating no seal → verdict seals tally dissent preserved decided closed → archive dedupe count 1 → Docs send+dedupe+receiving verified → case search consent + manual case labelled tags → export content-verified (1 review dissent, 2 cases) → import deduped final counts reconcile → fresh-load true-390 new context all 6 rooms overflow 0, desktop+mobile screenshots inspected → zero page errors.
- Tests: server **106/106**, 34 suites (deliberation honesty 10 pins, domain parity, lens macros, decision-matrix validation, batch1 repairs, a6 values); frontend **17/17**, 4 files (board 4 + lens-states 7 + unscored-guidance 2 + batch1-repairs 4, old-panel tests prove unmounted toolkit only); ESLint touched 0 errors/1 warning (set-state-in-effect load); full typecheck not claimed.
- Held/unsurfaced: manifest/Home re-entry vs Chambers fold decision + concept binary held for Claude/Home (shared manifest/menu untouched, Chambers link preserved); stakeholderImpact superseded by stakeholderMap named in footer/dossier; old toolkit/stack deletion owed after import check; cross-account review sharing has no substrate and is not faked; disparity audit not stored as case (named in UI); framework quick-check consequences/stakeholders inputs unbuilt with limitation shown. Evidence `~/workspace/ethics-build/` screenshots 00 side-by-side + 01–12 + concept + export.json, CONCEPT-CRITIQUE.md, walk.mjs, walk.log, server/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390.
- Count basis 50 builds incl Restaurant: **39 of 50 done, 11 remaining**. Next: **Commonsense**. Quality checkpoint 8 due after Neuro, before Welding.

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

Title: `Ethics: The Deliberation Table (held redesign, money off)`

Body outline:
- One app: Ethics redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
