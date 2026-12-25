# Handoff — Creator · Creator Studio v2 (`redesign/creator`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Creator
- GitHub branch: `redesign/creator` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `f2eb3376e1fa1d3a0656882dd0206eac38522b89`
- Base main: `6c4e591a51b4cc936d2112f4cfe30d9d58d323a2`
- Approved look: `~/workspace/lens-redesign/creator/APPROVED-LOOK.md`
- Concept picture: `concept-creatorstudio-v2.webp`, `concept-fanclub.webp` in `~/workspace/lens-redesign/creator/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/creator-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/creator/page.tsx` (M)
- `concord-frontend/components/creator/CreatorStudio.tsx` (A)
- `concord-frontend/tests/creator-studio.test.tsx` (A)
- `docs/lens-dossiers/creator.md` (A)
- `server/domains/creator.js` (M)
- `server/tests/creator-studio-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/creator-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Creator — Creator Studio v2 (Tier 1) DONE local
- Branch `local/creator-held-20261224`, head `f2eb3376e1fa1d3a0656882dd0206eac38522b89`, base/main `6c4e591a51b4cc936d2112f4cfe30d9d58d323a2` (ls-remote verified before commit, unmoved; main had moved twice during DIY/Creator start — Home #3377, Marketing #3373 + Real Estate #3372 — Creator built on latest). Local only, no push/PR.
- 6 files: `server/domains/creator.js` (+studio-board/settings/revenue-add/profile-save/profile-publish/comment-category/comment-reply/media-kit/export/import/calendar beside existing platforms/content/audience/revenue/demographics/tiers/subscriptions/payouts/queue/comments/goals), `server/tests/creator-studio-honesty.test.js`, creator page thin shell (old panels unmounted do-not-rewire), `components/creator/CreatorStudio.tsx`, `tests/creator-studio.test.tsx`, dossier created 8 sections. No shared menu/top/Home/manifest/hooks; no new font.
- Approved: Creator Studio v2 Ramaj 2026-12-22 17:41 ET (Fan Club v1 rejected 17:39). Tabs Overview · Creations · Feedback · Sales · Public profile · Plan · Audience · Media kit once; warm off-white/charcoal, amber sole action, one primary per room, no masthead/pennant/waveform. Creations grid filters/search, counters operator-recorded (draft = records not audience, no saves/sparkline/referrer invented); feedback Praise/Requests/Questions reconcile, replies recorded-not-sent; sales record per currency, On Concord vs received-elsewhere halves apart, legacy unstated separate, no grand total/$0.00, supporters/payouts record-only charging/payouts off; profile draft≠published, visitor preview published-only, https links refused otherwise; plan Idea→Making→Scheduled→Posted, queue reminder not auto-post, goal vs recorded numbers; audience entered/imported snapshots latest/growth dated, nothing live, Concord DTUs apart, segment shares of logged total; media kit every line source+date.
- Proof: exact-final populated TEST walk 28/28 after second polish (`studio01678440`: 4 creations stages → counters 1200/120/3 → Calendar confirmed+deduped → filter/search reconcile → feedback 1/1/1 reply-not-sent → sales USD310 halves + EUR50 + tier/supporter/payout records → audience 3410/+410/segment 70% → profile draft/visitor-empty/publish/dirty-edit/unsafe-link-refused → plan moves/queue/goal 3410-of-4000 → media kit build+download verified → export verified → import dedupe 4 + probe 1/1/1 counters-zero → overview agrees); fresh-load true-390 every tab overflow 0; server 68/68 across 8 creator suites (6 new pins); frontend 15/15 (6 new + keep-menu/pipeline-edit/pipeline-visibility unmounted green); ESLint touched 0 errors/27 warnings; zero page errors; full typecheck not claimed.
- Second polish from screenshots: format-varied card covers + initial watermark (no fake artwork), overview 3-col, feedback category tints, quiet selected ring, one-line counter note, phone tabs one scrollable row, filtered-out detail hidden. Critique names remaining gaps: no artwork/thumbnails or 28-day chart (no substrate), performance panel in Creations not Overview, avatar upload unbuilt, ecosystem footer link-only except Calendar counted.
- Held/unbuilt: manifest/Home pass, concept binary for PR, royalty cascade/listings/leaderboard/revenue-chart/keep-menu/report old panels unmounted records preserved, `royalty-summary` placeholder never surfaced, mixed-currency dashboard/timeseries summaries not shown, live analytics/saves/sparkline/referrer without logged segments, reply sending, auto-posting, charging/payouts/withdraw/buy (money off), signed-out public profile. Social/Marketplace/Messages link-only; Calendar + Files (downloads) counted.
- Evidence: `~/workspace/creator-build/screenshots/00-concept-vs-build.png` + 01–10 + concept, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-final.log`, `export-download.json`, `media-kit-download.txt`.
- Count basis 50 incl. Restaurant: done 9, remaining 41 of 50 (Tier 1: 8, Tier 3: 33), next Voice. Quality checkpoint 2 after Voice/Fashion (Forecast/DIY/Creator/Voice/Fashion), before Automotive. Not ready: later push choice, Ramaj merge/deploy, independent live second walk desktop + fresh 390.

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

Title: `Creator: Creator Studio v2 (held redesign, money off)`

Body outline:
- One app: Creator redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
