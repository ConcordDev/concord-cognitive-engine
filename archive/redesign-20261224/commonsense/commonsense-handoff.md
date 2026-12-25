# Handoff — Commonsense · The Commonplace Book (`redesign/commonsense`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Commonsense
- GitHub branch: `redesign/commonsense` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `c17ad51783c5796a7e40fa7e8ce27c58f521e3d5`
- Base main: `8b5226fda446e90a476074b10e2d14b4ab735aab`
- Approved look: `~/workspace/lens-redesign/commonsense/APPROVED-LOOK.md`
- Concept picture: `concept-commonplace.webp` in `~/workspace/lens-redesign/commonsense/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/commonsense-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/commonsense/page.tsx` (M)
- `concord-frontend/components/commonsense/CommonplaceBookBoard.tsx` (A)
- `concord-frontend/tests/commonsense-batch1-repairs.test.tsx` (M)
- `concord-frontend/tests/commonsense-build.test.ts` (M)
- `concord-frontend/tests/commonsense-commonplace.test.tsx` (A)
- `concord-frontend/tests/commonsense-thread.test.tsx` (M)
- `docs/lens-dossiers/commonsense.md` (M)
- `server/domains/commonsense.js` (M)
- `server/tests/commonsense-commonplace-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/commonsense-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Commonsense — The Commonplace Book (Tier 3) DONE local
- Branch `local/commonsense-held-20261224`, head `c17ad51783c5796a7e40fa7e8ce27c58f521e3d5`, base/main `8b5226fda446e90a476074b10e2d14b4ab735aab` (ls-remote verified before build and before commit; main unmoved). Local only, no push/PR/merge/deploy; branch-handoff pass deferred until queue done per Ramaj 2026-12-24 14:01 ET.
- 9 files: `server/domains/commonsense.js` (+commonplace-board aggregate one count basis, claim-source-add/delete with real resolved-source fetch via SSRF-guarded fetchPublicUrl, claim-to-docs dedupe, commonplace-export/import, basis on plausibility/conceptnet/confidenceQuery, ConceptNet bare-fetch+raw-error → guarded plain unavailable, confidenceQuery ConceptNet status), `server/tests/commonsense-commonplace-honesty.test.js` (10 pins), `components/commonsense/CommonplaceBookBoard.tsx` (1,335 lines), commonsense page thin shell (old capture-journal page replaced; .dtu export + per-entry Publish + Cancel/Escape + exceptions asterisk + duplicate notice + dispute + provenance + save acknowledgements preserved in board; ActionPanel/ConceptExplorer/FactsPanel/KnowledgeBaseWorkbench unmounted not deleted, macros wired Examples/Sources), `tests/commonsense-commonplace.test.tsx` (3), rewritten thread/build/batch1 page-contract tests to board contract same honesty behaviours, dossier rewritten. No shared menu/top/Home/manifest/hooks; no new font; money off.
- Approved The Commonplace Book Ramaj 2026-12-22 12:19 ET (room inside Research; standalone route kept, placement held). Rooms Check · Examples · Sources · History once; ivory paper/graphite pencil/sole indigo Check claim, signature claim inks pencil→indigo only when a resolved source confirms it, plain verdict words no score. Concept inventions not reproduced: breadcrumb/EM avatar/128 claims/74 sourced/invented citations+dates+history/D-tab over non-D claims/two indigo buttons/next-step contradicting state, illustrative "Mostly true" verdict + evidence prose (build invents no verdict; finding is operator's dated words, no finding = no verdict).
- Depth/honesty: ink earned mechanically — web reference fetched successfully by server with HTTP status+date; print locator/unreachable/named source/kind chip never ink; resolving = reachability not confirmation, stated everywhere; non-http refused, SSRF private blocked, failure plain no host/IP echo; check-ask dedupe standing entry, check-answer own-thread only disputed=contested miss honest; finding/exception provenance dates, dispute flag, exceptions view count+asterisk; facts stated confidence/source label (named = operator-claimed not resolved), extraction pattern-labelled preview vs explicit commit, inference derived product confidence+derivation, contradiction antonym/negation over own facts; plausibility plain verdicts, legacy score small with basis, nothing-checked named instead of default-80 dressed as plausible; defaults override most-specific, analogy candidate inferences labelled; ConceptNet crowd assertions contributors/weights not confirmation, confidence origins labelled + answered/not-asked/unavailable status, graph neighbourhood listed, taxonomy usage, provenance chain root source; counts claims=inked+pencil, with+without finding, disputed/exception/sources/resolved/facts-by-kind reconcile; export provenance pencil/inked, import dedupe question/locator/triple never overwrite; isolation pinned. Walk-caught fixes: header flex squeezed title to one-word column (restacked; stray span compile error caught by warm 500 and fixed before exact-final rerun), source-locator label mismatch in walk.
- Ecosystem: Docs counted transfer — claim with finding files with exception/dispute/pencil-inked status/every source+resolve note/provenance check id via existing dispatch, verified receiving page blocks, deduped by title; open claim refused. Research/Language/Calendar link-only labelled not counted; export/import JSON verified. .dtu export + Publish preserved existing controls.
- Proof exact-final populated TEST walk **23/23** `book64293950`, errors=[] — empty thread/rooms once/pencil rule/no invented 128 → claim pencil file locked → duplicate standing entry → finding+exception provenance holds/breaks → exceptions view → print source unresolved pencil → web source unreachable plain no IP leak stays pencil (**live ink false in this VM**: proxy DNS resolves public hosts to private benchmarking IP, SSRF guard correctly refuses; resolved-ink pinned server-side stubbed 200→inked) → dispute + answer contested → second claim filter → facts/inference 0.72 product/contradiction → extract preview 0 committed then commit labelled → plausibility breaks + nothing-checked → defaults override → analogy → sources/provenance → ConceptNet plain unavailable (answered false here) → confidence local origin+status → graph+taxonomy → Docs verified+dedupe → export verified → import deduped counts → history → fresh-load true-390 all 4 rooms overflow 0, desktop+mobile inspected → zero page errors.
- Tests: server **79/79**, 26 suites (commonplace honesty 10, parity, lens macros, checks build/restart, answer build, household fork parity); frontend **31/31**, 5 files (board 3 + lens-states 7 + batch1 4 + thread 5 + build pins 12; board/thread/build/batch1 24/24 rerun after header polish); ESLint 0 errors/1 warning (load effect); full typecheck not claimed.
- Held/unsurfaced: Research-room placement/manifest/Home/concept binary; live resolved-ink + ConceptNet-answered second walk owed where public DNS resolves; re-resolve in place unbuilt (delete+re-attach named); drawn graph unbuilt (listed neighbourhood); old panel deletion owed after import check. Evidence `~/workspace/commonsense-build/` screenshots 00 side-by-side + 01–10 + concept + export.json, CONCEPT-CRITIQUE.md, walk.mjs/log, pins/server/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390 with public DNS.
- Count basis 50 builds incl Restaurant: **40 of 50 done, 10 remaining**. Next: **Neuro**. Quality checkpoint 8 due after Neuro, before Welding.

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

Title: `Commonsense: The Commonplace Book (held redesign, money off)`

Body outline:
- One app: Commonsense redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
