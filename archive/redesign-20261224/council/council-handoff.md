# Handoff — Council · The Meeting Hall v2 (`redesign/council`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Council
- GitHub branch: `redesign/council` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `a46e1adb43f60a734e2c718e60b7de4950f623b4`
- Base main: `14f742fcc768e21c6406325d00f9f91c5c419094`
- Approved look: `~/workspace/lens-redesign/council/APPROVED-LOOK.md`
- Concept picture: `concept-meetinghall-v2.webp`, `concept-meetinghall.webp` in `~/workspace/lens-redesign/council/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/council-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/council/page.tsx` (M)
- `concord-frontend/components/council/MeetingHall.tsx` (A)
- `concord-frontend/tests/council-meetinghall.test.tsx` (A)
- `docs/lens-dossiers/council.md` (M)
- `server/domains/council.js` (M)
- `server/tests/council-domain-parity.test.js` (M)
- `server/tests/council-meetinghall-honesty.test.js` (A)
- `server/tests/owner-checks.test.js` (M)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/council-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Council — The Meeting Hall v2 (Tier 3) DONE local
- Branch `local/council-held-20261224`, head `a46e1adb4`, base/main `14f742fcc768e21c6406325d00f9f91c5c419094` (ls-remote verified before commit, unmoved). Local only, no push/PR.
- 8 files: `server/domains/council.js` (+hall-board/vote/close/discuss/calendar/export; public-proposal tally null while open; legacy proposal-vote status/deadline/one-ballot/method gates; public-audit projection), `server/tests/council-meetinghall-honesty.test.js` (5 pins), `server/tests/council-domain-parity.test.js` + `server/tests/owner-checks.test.js` (tally/recast contracts updated to secret-ballot behaviour), `components/council/MeetingHall.tsx`, council page thin shell (chamber/theatre/voices/workbench panels unmounted, shared records preserved), `tests/council-meetinghall.test.tsx` (4), dossier §10 appended preserving audit. No shared menu/top/Home/manifest/hooks; no new font (approved Alfa/Atkinson/Spline held, existing serif/sans stacks).
- Approved: Meeting Hall v2 Ramaj 2026-12-22 09:03 ET (v1 seat-per-voter superseded). Rooms Proposals · Polls · Minutes · Members · Bylaws once; honey-pine frame, plum curtain stage, ballot-paper panels, curtain plum sole action. Quorum gauge percent/cast/eligible/threshold agree, majority-of-current-members basis stated; aggregates only — turnout/presence bars, member search +N, no district claim (member records carry no district, stated in room); slip drops only on server-accepted ballot, choice never shown, pre-vote copy "sealed" not "recorded" (concept state-disagreement nit fixed + pinned), no running tally, stacks counts/percents only after close.
- Privacy/honesty: hall-board strips voter map/own choice/tally while open and account ids recursively; ballot audit rows name no voter; drafts author-only, audit rows targeting others' drafts scrubbed; explicit membership (opening never joins, authoring/voting require join, leave removes only caller, past ballots stay); one ballot, deadline enforced, receipt counts only; close author/admin, outcome quorum+method (simple/supermajority/consent), decision record + audit counts; ranked-choice/approval refused in hall vote+close with reason named, never closed as simple majority, UI offers no wrong ballot/close; legacy proposal-vote/list/audit-list same gates so no API bypass; discussion member-only via hall-discuss; attendance organiser's record not verified identity; Bylaws server-enforced standing rules + adopted amendments/policies with stacks, no invented articles.
- Proof: exact-final populated TEST walk 21/21 two accounts (`hall51593594`/`hallb51593594`, shared walk council so close outcome computed from real quorum — 2 ballots of 6 eligible, not carried, stacks revealed, decision written; earlier 19/21 run failed only the walk's case-sensitive mobile-render regex with overflow measured 0, and a rerun stopped on identical prior-walk TEST action text — both walk fixes logged in `walk-final.log`, product unchanged for those); fresh-load true-390 every room overflow 0; server 134/134 across 11 council/owner suites (5 new pins); frontend 26/26 across 8 council suites (4 new); ESLint touched 0 errors/23 warnings; zero page errors; full typecheck not claimed.
- Critique/polish fixes: sealed-not-recorded pre-vote copy, zero-width bar segment labels clipped → label only where segment fits, aggregates blank stretch → self-start + real Polls-in-the-hall counts row, serif display headings, selection resets choice/receipt/slip, ranked/approval refusal, id stripping + ballot-audit masking. Concept nits not reproduced: invented names/dates/Proposal 12/receipt IDs, district bars, Present/Voted member chips, checked-Yes slip, duplicate rooms/wordmark, saved-locally copy.
- Held/unbuilt: manifest/Home + approved fonts, concept binary for PR, ranked-choice tabulator/budget simulator/deliberation/conflict calculators/brain-council/theatre/voices/federation/alliance unsurfaced named records preserved, no hall import by design (shared records keep authors). Calendar (meeting confirmed+deduped) + Files (hall export content-verified, ballot choices never travel) counted; Wallet/Messages link-only labelled.
- Evidence: `~/workspace/council-build/screenshots/00-concept-vs-build.png` + 01–08 + concept, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-final.log`.
- Count basis 50 incl. Restaurant: done 21, remaining 29 of 50 (Tier 1: 0, Tier 3: 29), next Analytics after quality checkpoint 4. Not ready: later push choice after Home/stack, Ramaj merge/deploy, independent live second walk desktop + fresh 390.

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

Title: `Council: The Meeting Hall v2 (held redesign, money off)`

Body outline:
- One app: Council redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
