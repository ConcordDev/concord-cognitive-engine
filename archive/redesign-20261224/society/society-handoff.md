# Handoff — Society · The Guild Hall (`redesign/society`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Society
- GitHub branch: `redesign/society` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `d69fb020d8f0eaeea4d82912c084d34e9afade5d`
- Base main: `8b5226fda446e90a476074b10e2d14b4ab735aab`
- Approved look: `~/workspace/lens-redesign/society/APPROVED-LOOK.md`
- Concept picture: `concept-guildhall.webp` in `~/workspace/lens-redesign/society/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/society-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/society/page.tsx` (M)
- `concord-frontend/components/society/GuildHallBoard.tsx` (A)
- `concord-frontend/tests/guild-hall-board.test.tsx` (A)
- `docs/lens-dossiers/society.md` (M)
- `server/domains/society.js` (M)
- `server/tests/society-domain-macros.test.js` (M)
- `server/tests/society-guild-hall-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/society-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Society — The Guild Hall (2026-12-24)
- Branch `local/society-held-20261224`, head `d69fb020d8`, base/main `8b5226fda446e90a476074b10e2d14b4ab735aab` (ls-remote rechecked before commit, unmoved). Local only, no push/PR/merge/deploy; branch-handoff pass deferred until queue done per Ramaj 2026-12-24 14:01 ET.
- Approved The Guild Hall Ramaj 2026-12-22 13:10 ET. Rooms Houses · Factions · Events · Standing · News. 7 files: society page thin shell (room hotkeys 1–5, DepthBadge/CrossLensRecents), `GuildHallBoard.tsx` 991 lines (DataExplorer + SocietyActionPanel preserved mounted in Standing), board test (4), domain additions, honesty test (9 pins, pins-first 0/9), macro-count contract updated 17→28 naming 11 hall macros, dossier rewritten 8 sections. No shared menu/top/Home/manifest; no new font; no coin amounts, rewards not-open.
- Substrate: 17 World Bank wb-* macros preserved unchanged and mounted via preserved panels. No houses/factions/events substrate existed; new shared hall records in-domain (houses, one-house membership, stances, events, rsvps, news, acts, once-credited set): hall-summary/house-found/house-join/house-leave/stance-set/event-create/event-rsvp/news-publish/hall-export/hall-import/house-to-docs; anonymous writes explicitly refused. Unsurfaced named: NPC-society tabs (culture/entity_economy/autonomy/conflict/teaching/persona) + AgentBuilder domains untouched; WorldBankExplorer unmounted deletion owed; officers/treasury/bespoke crests/moderation do not exist.
- Honesty: standing from recorded acts only, formula printed (founded 10, hosted 10, RSVP going 5, news 3, joined 2, stance 1, cap 100; labels Strong≥70/Steady≥40/Rising≥15/New), meter fill = standing/100 same value as number/label; active-this-week distinct members with acts in 7 days; one house at a time switching named; stance share bar defined with counts/percentages/denominator, no stances no bar; RSVP one recorded state, gold primary and card agree, going counts recorded only, credit once per user-event; news source label required publisher-stated not verification, real server publish time, no raw author ids; import global dedupe, membership/RSVP/standing never imported. Concept inventions not reproduced: pre-filled houses/counts/standing/events/news/dates, RSVP disagreement, meter/label inconsistency, unexplained stance segments, segmented your-house bar, illustrative timestamps.
- Ecosystem: Docs house charter counted transfer verified receiving blocks (standing 31 of 100 + basis), deduped by title, member-only; Council/Calendar/Messages/Quest Board link-only; export download content-verified (kind, provenance), import deduped.
- Proof exact-final two-account TEST walk **15/15** founder `founder25124485` member `member25124485`, errors=[] — rooms/no inventions/no coin amounts → found Emberfall banner standing 10 active 1 → event calendar going 0 → news source/time → Thornvale founded shared hall → gold RSVP going 1 state agrees → stance allied share 100% defined → founder rival + RSVP going 2 → join switches members 2 standing 31 Rising → standing formula/recent acts/preserved World Bank explorer → Docs charter verified/deduped → export verified → import deduped → ecosystem link-only → fresh-load true-390 all 5 rooms overflow 0, desktop+mobile inspected. Fixes: explicit anon refusal (generic verb guard missed hall verbs), global import dedupe; both pinned before exact-final walk.
- Tests: server **69/69**, 22 suites (guild-hall honesty 9 + domain macros/parity/export/wb-refusal/catalog); frontend **9/9**, 2 files (board 4 + society-lens-states 5 unchanged); ESLint 0 errors/3 warnings; full typecheck not claimed.
- Held/unsurfaced: manifest/Home/concept binary; World Bank external-answer second walk owed (presence/framing/refusal preserved, live answered series not walked); NPC tabs/AgentBuilder unsurfaced, WorldBankExplorer deletion owed; one crest mark all banners; shared hall state, exact shared counts not asserted. Evidence `~/workspace/society-build/` screenshots 00 side-by-side + 01–09 + concept + export.json, CONCEPT-CRITIQUE.md, walk.mjs/log, pins/server/frontend/eslint logs. Not ready until push choice after Home/stack clears, Ramaj merge/deploy, independent live second walk desktop + fresh 390.
- Count basis 50 builds incl Restaurant: **49 of 50 done, 1 remaining**. Next: **Mind of Concord** (final lens, then final audit + branch-handoff pass).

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

Title: `Society: The Guild Hall (held redesign, money off)`

Body outline:
- One app: Society redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
