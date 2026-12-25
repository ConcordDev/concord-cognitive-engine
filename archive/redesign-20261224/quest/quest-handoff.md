# Handoff — Quest · The Quest Board (`redesign/quest`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Quest
- GitHub branch: `redesign/quest` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `ddc2245f2fc2a1491998cf9bb36a4d1f10526b1c`
- Base main: `8b5226fda446e90a476074b10e2d14b4ab735aab`
- Approved look: `~/workspace/lens-redesign/questmarket/APPROVED-LOOK.md`
- Concept picture: `concept-questboard.webp` in `~/workspace/lens-redesign/questmarket/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/quest-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/questmarket/page.tsx` (M)
- `concord-frontend/components/questmarket/TownBoard.tsx` (A)
- `concord-frontend/tests/quest-board.test.tsx` (A)
- `docs/lens-dossiers/questmarket.md` (M)
- `server/domains/questmarket.js` (M)
- `server/tests/questmarket-quest-board-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/quest-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Quest — The Quest Board (2026-12-24)
- Branch `local/quest-held-20261224`, head `ddc2245f2f`, base/main `8b5226fda446e90a476074b10e2d14b4ab735aab` (ls-remote rechecked before commit, unmoved). Local only, no push/PR/merge/deploy; branch-handoff pass deferred until queue done per Ramaj 2026-12-24 14:01 ET.
- Approved The Quest Board Ramaj 2026-12-22 13:06 ET. Rooms Quests · Bounties · Party · Turn-in · Reputation. 6 files: questmarket page thin shell (room hotkeys 1–5, DepthBadge/CrossLensRecents), `TownBoard.tsx` 1,124 lines, board test (4; no pre-existing page tests), domain additions, honesty test (11 pins, pins-first 0/11), dossier rewritten 8 sections. No shared menu/top/Home/manifest; no new font; money off — rewards not open yet.
- Substrate: full existing lifecycle wired (post/cancel/update/list/accept/submit/verify/abandon/myClaims/questClaims/reputation/achievements/guilds); postQuest now stores objectives. New board-summary (lanes/counts/views/seal-stamp/guilds/reputation basis, no reward/wallet/escrow fields, no raw user ids), board-post (forces reward 0, refuses reward input), objective-toggle (claimant-only), board-export/import (pinned quests only, rewards stripped, claims/standing never imported), quest-to-docs; verifyClaim rewardsNotOpen guard refuses legacy escrow payout from board. Unsurfaced named do-not-rewire: walletGet/escrow/payout amounts, rewardEconomics/balanceDifficulty/leaderboardRank/achievementUnlock/guildScore calculators, external GitHub bounties feed; old panels unmounted not deleted (MarketHeader/QuestBoard/MyClaims/VerifyQueue/Rewards/Guilds/Leaderboard/ReputationCard/AchievementShowcase/BountiesFeed/PlanningTools), deletion owed after import check; no place/distance/duration/role substrate; guild-bound posting not in board form.
- Honesty: no coin amounts anywhere, header chip rewards not open; seal only after recorded acceptance (own-accept refused, capacity seats from recorded claims); objectives unchecked/disabled before acceptance, check only on own live claim; one state per quest (accepted leaves open lanes); submitted is not stamped, standing/XP only on poster-verified turn-in (75 XP medium walked), rejected earns nothing and reopens; lane counts reconcile printed, showing/+N exact from filtered pool; party fit seats filled, no invented roles; reputation aggregate without raw ids. Concept inventions not reproduced: wordmark, invented names/places/distances/times/counts/reputation numbers, pre-checked objective, quest in two states, role-fit math, standing dots/avatars, level lanes (difficulty lanes), near-me/short filters (absence named).
- Ecosystem: Docs pinned-quest counted transfer verified receiving blocks (objectives + rewards-not-open basis), deduped by title; Society/Expedition/Messages link-only, Wallet payments not open; export download content-verified (kind, no reward fields, provenance), import deduped.
- Proof exact-final two-account TEST walk **19/19** giver `giver7283325` taker `taker7283325`, errors=[] — rooms/rewards chip/no coin amounts → pin quest own-accept refused objectives disabled → pin bounty → found guild → taker search narrows objectives disabled no seal → accept seal seats 1 of 2 → objectives check 2 of 2 → submit proof awaiting not stamped → reputation zero → giver verdict stamp 75 XP no coin → taker standing First Steps stamp verdict note → guild join 2 members → Docs verified/deduped → export verified → import deduped → ecosystem link-only → fresh-load true-390 all 5 rooms overflow 0, desktop+mobile inspected. Polish: optimistic objective checkboxes with rollback (walk-caught lag), room-correct selected rail; exact-final rewalk after polish.
- Tests: server **49/49**, 10 suites (board honesty 11 + domain parity + export provider + post-escape); frontend **4/4**, 1 file; ESLint 0 errors/2 warnings; full typecheck not claimed.
- Held/unsurfaced: manifest/Home/concept binary; legacy escrow operator path is Ramaj/Claude decision (board refuses payout, named); old-panel deletion owed; calculators/feed/leaderboard-by-account unsurfaced; guild-bound posting unbuilt in form; shared board state, exact shared counts not asserted. Evidence `~/workspace/quest-build/` screenshots 00 side-by-side + 01–08 + concept + export.json, CONCEPT-CRITIQUE.md, walk.mjs/log, pins/server/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390.
- Count basis 50 builds incl Restaurant: **48 of 50 done, 2 remaining**. Next: **Society**.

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

Title: `Quest: The Quest Board (held redesign, money off)`

Body outline:
- One app: Quest redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
