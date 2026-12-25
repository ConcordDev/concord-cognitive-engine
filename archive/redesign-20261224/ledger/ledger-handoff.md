# Handoff — Ledger · The World Book (`redesign/ledger`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Ledger
- GitHub branch: `redesign/ledger` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `db73c58aba24450f063df7368acc09454f111361`
- Base main: `8b5226fda446e90a476074b10e2d14b4ab735aab`
- Approved look: `~/workspace/lens-redesign/ledger/APPROVED-LOOK.md`
- Concept picture: `concept-worldbook.webp` in `~/workspace/lens-redesign/ledger/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/ledger-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/ledger/page.tsx` (M)
- `concord-frontend/components/ledger/WorldBookBoard.tsx` (A)
- `concord-frontend/tests/components/LedgerLensPage.test.tsx` (M)
- `concord-frontend/tests/ledger-lens-states.test.tsx` (M)
- `concord-frontend/tests/world-book-board.test.tsx` (A)
- `docs/lens-dossiers/ledger.md` (M)
- `server/domains/ledger.js` (M)
- `server/tests/ledger-world-book-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/ledger-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Ledger — The World Book (2026-12-24)
- Branch `local/ledger-held-20261224`, head `db73c58aba`, base/main `8b5226fda446e90a476074b10e2d14b4ab735aab` (ls-remote rechecked before commit, unmoved). Local only, no push/PR/merge/deploy; branch-handoff pass deferred until queue done per Ramaj 2026-12-24 14:01 ET.
- Approved The World Book Ramaj 2026-12-22 12:57 ET. Rooms Books · Entries · Houses · Audit. 8 files: ledger page thin shell (room hotkeys 1–4, DepthBadge/CrossLensRecents), `WorldBookBoard.tsx` 1,008 lines (preserved anomaly workspace mounted in Audit: world select + URL persistence, reread note, watchlist, anomaly JSON/CSV export, GlobalFlowPulse, FactionDossier, parity/liens lists), board test (4), LedgerLensPage (5) + ledger-lens-states (9) updated to enter via Audit with assertions preserved, domain additions, honesty test (10 pins, pins-first 0/10), dossier rewritten 8 sections. No shared menu/top/Home/manifest; no new font; money off, Marketplace selling not open.
- Substrate: pre-existing read-only anomalies/faction_economy/flow_summary preserved untouched; no books/entries substrate existed, so per-user World Book records added in-domain (books/entries/audits, sequential E-#### never reused). Macros book-board/book-create/entry-draft/entry-list/entry-record/entry-correct/entry-delete/house-list/audit-run/book-export/book-import/entry-to-docs. Unsurfaced named: no guild permission substrate (operator opens own books), houses are operator-recorded names not verified Society factions, no shared book, anomaly amounts are economy-row amounts separate from book marks.
- Honesty: marks in-world only — not real money, not Concord Coin, not wallet, recording moves no value, printed in header/basis/every amount; totals recorded-only, drafts + corrected originals excluded; correction keeps original struck with reason, amended counts once, recorded/corrected delete refused server-side; entry numbers sequential never reused; houses aggregate recorded-only case-insensitive, draft-only house excluded, house sum reconciles to book total; audit pass only from a recorded run, checked counts all entries while totals recorded-only (concept contradiction resolved and printed), discrepancies derived (missing book / corrected without superseding / duplicate numbers); amount validation integer 0..1e9; anon writes refused; isolation per user. Concept inventions not reproduced: invented houses/counts/marks (128/86/64/37/315/1,245), numbering/pagination mismatch, audit pass without run, "Guild only" fake permission, active-tab mismatch.
- Ecosystem: Docs recorded-entry counted transfer — verified receiving page blocks (120 marks (in-world), not-real-money basis, TEST record text), deduped by title second send created nothing; draft-to-Docs refused server-side. Quest Board/Society/Expedition Journal link-only labelled, Marketplace selling not open; export download content-verified (kind concord-ledger-world-book, 1 book/4 entries/1 audit, provenance), import own export deduped nothing overwritten, correction links remapped pinned.
- Proof exact-final populated TEST walk **16/16** `book63731321`, errors=[] — empty rooms once in-world pill no audit pass no concept inventions → open Guild Stores → draft E-0001 120 excluded totals 0 → sole-indigo record inks 120 → Alden 60 recorded 180 → correct to 55 original kept struck totals 175 counts reconcile → books spread showing 3 of 3 houses rail → Thalor draft excluded → houses aggregate 2 of 2 search Thalor 0 of 2 Alden recorded-only list → audit no-pass → run audit 4 checked 0 discrepancies basis → preserved anomalies reread note + watchlist + world select → Docs verified/deduped → export verified → import deduped counts unchanged → ecosystem link-only → fresh-load true-390 all 4 rooms overflow 0, desktop+mobile inspected. Polish from screenshots/test: duplicate "Record entry E-####" accessible name renamed row action, amount column widened, "kept above"→"kept in this book", plural grammar; exact-final rewalk after polish.
- Tests: server **41/41**, 13 suites (world-book honesty 10 + ledger domain/lens macros + economy-flows); frontend **18/18**, 3 files (board 4 + page 5 + lens-states 9); ESLint 0 errors/3 warnings (load-effect pattern); full typecheck not claimed.
- Held/unsurfaced: manifest/Home/concept binary; preserved anomaly panels dark re-skin held; houses unverified vs Society, Quest/Society/Expedition link-only; anomaly rows shared economy-DB state, exact shared counts not asserted (honest empty/error shapes + reread/watch walked). Evidence `~/workspace/ledger-build/` screenshots 00 side-by-side + 01–08 + concept + export.json, CONCEPT-CRITIQUE.md, walk.mjs/log, pins/server/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390.
- Count basis 50 builds incl Restaurant: **47 of 50 done, 3 remaining**. Next: **Quest**.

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

Title: `Ledger: The World Book (held redesign, money off)`

Body outline:
- One app: Ledger redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
