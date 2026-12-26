# F5 Town Square — first-pass handoff (ready for independent audit)

Not generational, not merged, not deployed, not live. Money off, local held.
Builder never grades itself; independent audit next, refinement loop until
generational verdict. F4 cap does not lower the F5 bar.

## Stack state

- Worktree `~/workspace/wild-sweep/wt`, branch `local/wild-sweep-held-20261225`
- Base main `5e5a737579` (live-verified unchanged at start and end; no rebase)
- F5 base `e7fcb4fb58` (F4 capped) → head `c5372a7b49`
- Commits: `5f8dd514f5` backend, `f420da6b89` screens,
  `263240be4b` council-cycle privacy pin, `c5372a7b49` walk polish
- Diff vs F5 base: 12 files +1,995/−23. Patch `f5.patch` 118,700 B,
  sha256 `61776367be4f78a6193a8a11840a8035a2e0ad96d549e5e39d68ac19a31bcff2`,
  reverse-checked.

## What was built

Society gains a first/default tab **Town Square** (Newspaper icon, key `w`);
no 84th app, no manifest/Home change. Existing society tab queries now fire
lazily per tab so the newspaper default does not load every domain.

- `server/lib/town-square.js` — the single privacy projection and only read
  path. Week (rolling 7 days, basis named), citizens roll, citizen page,
  council board, my petitions, petition detail, petition, vote.
  - Stories: resident art/music ("Made by Concord, by itself"), named-citizen
    use-lens worked examples ("Wren, a Concord citizen"), tested ideas via the
    F4 notebook allowlist. Citizens are labelled Concord citizens, never
    people; people (person-started runs, other players) never appear.
  - Field allowlists only: detail/prompt/idea/provider/model/seed/fileHash/
    projectId never leave the server. Outputs re-verified public at read
    time; made-private/deleted drop with an honest `unavailable` count;
    a source made private drops its name only.
  - Quiet / tried-nothing-kept / never-tried are three distinct states with
    plain tries + reason words. Chronological, orderNote says nothing is
    ranked or featured yet. Truncation carries totals / lower-bound flags.
  - Decisions: resolved petitions from sessions closed in the window,
    petitioner projected (you / a Concord member / named citizen), tally
    counts only, voter ids never.
- Vote integrity: identity forced from the signed-in actor; a supplied
  memberId that differs is refused (`member_mismatch`), never recorded.
  `council-engine.castVote` now checks petition exists, unresolved, session
  open. One vote per person, change replaces. Legacy
  `realm_council.cast_vote` goes through the same forced path;
  `list_petitions` is projected (petitioner_id dropped, id/topic/resolution
  kept for CouncilPanel); open/close session operator-only (internal cycle
  calls the engine directly, unaffected); submit caps topic/body.
- Petition: signed-in, topic 3–120, body ≤2000, idempotency key required,
  realm must exist, replay same fingerprint returns alreadyFiled, mismatch
  refused, 5/rolling-day rate, immediate transaction + busy_timeout,
  waiting-vs-sitting read back truthfully.
- Migration 559 (was free; 558 last): `council_petitions.idempotency_key` +
  unique partial index, read indexes; shape-repair drops wrong-shape named
  indexes, duplicate keys keep earliest and clear later (rows kept); down
  drops indexes only, column stays (named).
- Ask-first: `town_square.petition`/`vote` and legacy
  `realm_council.cast_vote`/`submit_petition` HIGH; reads not. Generic
  action bypass pinned (F3 lesson).
- Intensity and lens-uses untouched. No featuring, no new autonomous acts.
- Panel `components/town-square/TownSquarePanel.tsx`: warm-paper newspaper,
  rooms This week / Citizens / Council, citizen detail with back. Error
  state never reads as quiet; stale read labelled; showing X of Y;
  petition form with per-press idempotency key regenerated on edit/success;
  vote buttons aria-pressed; text ≥14px, targets ≥40px.

## Tests

- Fail-before: `f5/fail-before.log` (import missing, exit 1).
- Server `town-square.test.js` 13/13: four story kinds + allowlist deep-scan
  (SECRET/provider/model/fileHash/projectId/prompt absent), person/spoofed/
  unknown-job/private/deleted/source-private, quiet three states, window
  boundary + truncation pages, decisions projected, citizens labels/counts,
  citizen pagination + person not_found, petition waiting/double/mismatch/
  caps/rate, vote spoof/change/closed/resolved/nonexistent/bad, council/my
  payloads, ask-first HIGH + generic bypass, migration partial/dup repair,
  cross-process petition-one-id + vote race exact rows.
- Touched server suites 88/88 (town, council-engine, councils-sit-when-asked,
  council-petition-effects, domain-logic-council-votes, autonomy-proof-run,
  conkay-lab-notebook). One existing pin updated: list_petitions now asserts
  the privacy projection instead of raw petitioner_id.
- Frontend panel 4/4 (stories/bylines/links, quiet vs error-never-quiet,
  citizen roll/page, petition+vote presses); touched frontend 11/11 with
  CouncilPanel + society-lens-states. ESLint changed files clean.
- Scoped tsc (panel + society page): one pre-existing error in
  `components/viz/MapView.tsx` (topojson-client types), untouched chain.
  Full-app tsc owed CI/memory, as every feature.

## Walk (exact-final code)

Dev servers on this VM, isolated TEST DB `f5/devdata`, autonomy off, seeded
labelled TEST data (`f5/seed.mjs`: citizen Wren, TEST Realm, real PNG/WAV
media, runs, claim, sitting + closed council sessions), fresh TEST account.

- Desktop 1440: 18/18 assertions — week stories/bylines/tries/decision,
  picture really loads (naturalWidth 800), song player, citizen page via
  byline, citizen roll, council petition joins sitting session, my
  petitions, vote aye → change nay one row, overflow 0.
- Fresh-load 390 new context: week + council, overflow 0.
- Quiet week on a separate fresh TEST DB (`f5/devdata-quiet`, no seed):
  "Nothing was tried this week" + quiet line, desktop + 390, overflow 0.
- Screenshots `f5/screenshots/` 01–08 PNG+WebP, viewed. Console errors:
  11× 401 pre-login probes, expected.
- Walk-found defects fixed + re-walked: seeded media missing `engagement`
  (seed shape, not product); 153 realms truncated the petition picker
  alphabetically — sitting councils now first, "(sitting now)" label,
  "Showing 100 of 153 councils" count shown.

## Seams for Claude / auditor attention

- Featuring/quality ranking: none, chronological only (prompt seam).
- New autonomous acts and lens-uses permission list: untouched (prompt seam).
- NPC voting: citizens petition; no NPC vote caster exists or was added.
- Realm picker capped at 100 (sitting first, count shown); full search
  picker is a look/discovery seam.
- Kay chat unwalked (brains offline); ask-first/action level pinned.
- Signed-in reading is a named choice (all town reads require sign-in).
- Look/discovery: newspaper panel inside Society; final look Claude's.

## Pass 2 (audit-1 defects 1–4) — ready for defects-only re-audit

Not generational, not merged/deployed/live. Money off, local held.
Head `6da940b60d` (backend `bb44fa8cd8`, screens `6da940b60d`) on
first-pass `c5372a7b49`. Pass-2 diff 8 files +558/−112; cumulative
F5 13 files +2,474/−56. Fail-before: server pins 13 pass / 6 fail
(`f5/pass2-fail-before.log`), frontend 4 pass / 3 fail
(`f5/pass2-fe-fail-before.log`).

1. **Attribution** — worked example requires DTU
   `meta.authoredBy = emergent:<actor>` and no person owner, else
   unavailable (person/other-citizen shapes pinned, deep-scan clean).
   `tries.byStatus` allowlisted (done/failed/not_kept/nothing_done/
   refused), rest aggregate `unknown`.
2. **False quiet** — quiet only when no stories, no decisions,
   nothing unavailable, not truncated; `weekLine` says made-but-
   unavailable / lower-bound plainly. Resident unavailable-only page
   no longer says "Nothing recorded yet".
3. **Truncation/counts** — citizen activity fetch is page-aware
   (bounded 1000/source), runs+petitions+votes all flag truncation,
   501 petitions counted exact and reachable, total/unavailable
   lower-bound rendered. `madeCount` only page-showable job/actor
   pairs (resident art/music, citizen use_lens), basis line updated.
   Panel show-more: citizens, council open (21st votable), my
   petitions, decisions; showing X of Y each; council/mine/decisions
   stale-labelled on refresh failure. Evidence-only tested idea
   links "Open the notebook evidence" → `/lenses/research?tab=notebook`
   with receipt sha title.
4. **Integrity** — legacy `realm_council.submit_petition` routes
   through townPetition (signed-in anon/guest refused, topic 120,
   rate 5/day, idempotency key honoured, fresh key when absent,
   session-targeted filing derives realm/season, closed refused).
   Rate count inside the immediate transaction (cross-process
   4 filed + 6 parallel distinct keys → exactly 1 lands, total 5).
   Idempotency scoped by petitioner_kind (migration 559 index
   kind+id+key, dedupe scoped; NPC same id+key does not block the
   person). Petition after close waits on next season's scheduled
   session; closed session/closed_at/decisions untouched.
   `closeSession` open-only, one immediate transaction, nonexistent/
   scheduled/reclose refused, closed_at written once; `openSession`
   refuses reopening closed. Council cycle closes stale open only;
   emptied scheduled rows removed after carry, never fake-closed.

Tests exact: server town 19/19, touched 94/94 (88 basis + 6 new);
frontend panel 8/8, touched 15/15; ESLint changed clean both sides;
full-app tsc owed CI/memory. Walk exact-final isolated TEST DB
`f5/devdata-pass2` (`f5/seed-pass2.mjs`, `f5/walk-pass2.mjs`):
10/10 desktop 1440 + fresh-load 390 — unavailable-only week not
quiet, decision shown, council showing 20 of 21 → show-more →
petition 21 votable aye, petition to closed realm waits, decision
stays in paper, overflow 0 both. Screenshots
`f5/screenshots-pass2/` 01–05 PNG+WebP, 01 + 05 viewed. Console
11×401 pre-login probes. Servers stopped, next-env restored.

Patches: `f5.patch` 153,737 B sha256 `21b12c88…8775f`,
`f5-pass2.patch` 70,220 B sha256 `1cd6a016…0c6b4e`, both
reverse-apply checked. Seams unchanged: featuring (citizen roll
sorts by madeCount — a ranking of sorts, Claude's featuring seam),
new acts, lens-uses, NPC voting, lobby, realm picker 100 cap,
Kay unwalked, signed-in reading, full tsc, final look Claude's.

## Pass 3 (F5-AUDIT-2 defects 1–4)

Head `bc653c9ffa` (backend `226f0e5df4`, screens `bc653c9ffa`) on
pass-2 `6da940b60d`. Pass-3 diff 5 files +191/−25; cumulative F5
13 files +2,640/−56. Fail-before: server 19 pass / 4 fail
(`f5/pass3-fail-before.log`), frontend 8 pass / 1 fail
(`f5/pass3-fe-fail-before.log`).

1. Archived is history like closed: `isHistory` = non-open,
   non-scheduled. `openSession` refuses (conditional upsert +
   post-check, no resurrect, closed_at untouched); realm petition
   waits on next season; session-targeted filing refuses
   `session_not_open`; cycle (`openSessionsWithBusiness`) skips —
   waiting business stays scheduled, never moved into archive.
   Pin: archived open/targeted/realm/cycle same-season, decision
   stays, next-season cycle opens waiting sitting, vote lands.
2. Citizen past 1000 reachable: fetch bound is the asked page
   (`max(500, offset+limit)`, no 1000 ceiling); petition/vote
   totals exact COUNTs so total stable at every offset; only
   unverified runs past fetch make total/unavailable lower-bound.
   Pin 1501 petitions offsets 0/950/1000/1450/1500 total 1501
   exact, hasMore truthful, no empty show-more page.
3. Week unavailable lower bound: `unavailableIsLowerBound`
   server field (= candidate/tested truncation), weekLine
   "At least 500 things were made…", panel "At least N more…".
   Exact small count stays exact. Frontend pin.
4. Tested-idea DTU authorship verified: note linked only when
   `meta.authoredBy === RESEARCHER` (concord-solver-research) and
   owner null. Person/other/owned notes drop the DTU link;
   evidence link stands alone; no-evidence owned note counts
   unavailable. Seed fixture corrected to researcher authorship.
   Pin person/other/owned/real shapes, no secret/person id leak.

Tests exact: server town 23/23, touched 98/98 (94 basis + 4 new:
town, council-engine, councils-sit-when-asked,
council-petition-effects, domain-logic-council-votes,
autonomy-proof-run, conkay-lab-notebook); frontend panel 9/9,
touched 16/16 (+ CouncilPanel, society-lens-states); ESLint
changed clean both sides; scoped tsc alias-unresolved
(`@/lib/lens-kit/api`, known), full-app tsc owed CI/memory.
Walk exact-final isolated TEST DB `f5/devdata-pass3`
(`f5/seed-pass3.mjs`, `f5/walk-pass3.mjs`): 8/8 desktop 1440 +
fresh-load 390 — archived decision shown, petition to archived
realm waits, decision stays, citizen Showing 20 of 1502 →
show-more ×50 → Showing 1020 of 1502 past 1000, overflow 0
both. Screenshots `f5/screenshots-pass3/` 01–05 PNG+WebP,
01 + 05 viewed. Console 11 errors (10×401 pre-login + 1).
Walk honesty: first runs citizen roll Wren past first page
(seeded citizens), script show-more-citizens fixed, rerun 8/8.
Servers stopped, ports free, next-env restored.

Patches: `f5.patch` 165,229 B sha256 `7f40845c…f9aa7`,
`f5-pass3.patch` 24,924 B sha256 `ae793865…bf10`, both
reverse-apply checked. Seams unchanged: agenda carry (no
producer), featuring/madeCount sort, new acts, lens-uses, NPC
voting, lobby, realm picker 100 cap, Kay unwalked, signed-in
reading, full tsc, final look Claude's. Ready defects-only
re-audit; not generational/merged/live. Money off, local held.

## Pass 4 (F5-AUDIT-3 defects 1–2)

Head `92e001b582` (backend `a55104f280`, screens `4ff170d768` +
`92e001b582`) on pass-3 `bc653c9ffa`. Pass-4 diff 4 files
+157/−23; cumulative F5 13 files +2,774/−56. Fail-before server
23 pass / 3 fail (`f5/pass4-fail-before.log`, all three new pins).

1. Citizen/resident page pages over verified activity: runs scan
   newest-first in 500 batches until one verified story past the
   asked page (proves hasMore) or runs exhaust (totals exact).
   Bounded by asked page + unavailable/non-story runs skipped.
   Unavailable head 600 + 30 verified: page 1 fills 20, total 21
   lower-bound, unavailable 600 lower-bound, hasMore true; page 2
   remaining 10, total 30 exact, unavailable 600 exact, hasMore
   false. Same pin resident art. Source tie order = activity id,
   matching merged sort. Panel total/unavailable from latest page
   (exact once scan exhausts), never "none can be opened" while
   verified stories show.
2. Orphan vote count joins petitions: vote with missing petition
   counts nowhere; total = joined votes only, pin total 1.

Tests exact: server town 26/26, touched 101/101 (98 basis + 3 new);
frontend panel 10/10, touched 17/17; ESLint changed clean both
sides; scoped tsc alias-unresolved (`@/lib/lens-kit/api`, known),
full-app tsc owed CI/memory. Walk exact-final isolated TEST DB
`f5/devdata-pass4` (`f5/seed-pass4.mjs`, `f5/walk-pass4.mjs`):
7/7 desktop 1440 + fresh-load 390 — Showing 20 of 21 or more,
At least 600 unavailable, kept examples 0–19, show-more Showing
30 of 30 exact unavailable 600, phone same first page, overflow
0 both. Screenshots `f5/screenshots-pass4/` 01–03 PNG+WebP,
01 + 03 viewed. Console 11×401 pre-login probes. Servers
stopped, ports free, next-env restored, tree clean.

Patches: `f5.patch` 173,323 B sha256 `16776c0b…500c4`,
`f5-pass4.patch` 16,352 B sha256 `36b57d31…db9`, both
reverse-apply checked. Seams unchanged: agenda carry, featuring/
madeCount sort, new acts, lens-uses, NPC voting, lobby, realm
picker 100 cap, Kay unwalked, signed-in reading, full tsc, final
look Claude's. Ready defects-only re-audit; not
generational/merged/live. Money off, local held.
