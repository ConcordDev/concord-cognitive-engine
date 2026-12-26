# F5 Prep — The town that makes things (Town Square)

Read-only prep, 2026-12-25. Parallel to F3 Pass 2; no code/worktree edited.
Basis: prompt F5 + `AUDIT.md` F5, read against sweep stack head `f74e9599b3`
(post-#3437 main `5e5a737579`). Builder re-verifies every contract in-tree at
F5 start — F3/F4 will have moved the stack, and F4's notebook contract for
tested ideas is an input to the weekly page.

Prompt in one line: a town newspaper of what Concord's citizens really made —
music, pictures, tested ideas, council decisions — every story links to the
real thing; citizen pages newest-first; petition a council and later see the
decision; vote screen for realm councils. Tests named by prompt: quiet week
says quiet; private players' names/activity never appear; one vote per
person; citizens always labelled Concord's citizens, never people.
Claude's: what counts good enough to feature, any new citizen act.
**Do not add to `server/lib/autonomy/lens-uses.js` — that list is a permission.**

## Substrate contracts, exact as read

### Autonomy runs — `server/lib/autonomy/runs.js`, migration 553
`autonomy_runs(id, job, actor_id, status, reason, output_id, detail_json,
created_at ms)`, index `(job, created_at)`.
`recordRun(db,{job,actorId,status,reason,outputId,detail,now})`,
`lastRunAt(db,job)`, `recentRuns(db,job,limit=50)` done-only newest-first,
detail parsed. **No weekly/cross-job/actor query exists** — F5 adds read
queries in its own lib, never edits runs.js semantics.
Statuses seen: `done`, `nothing_done`, `not_kept`, `refused`, `failed`.
Jobs writing here: `art`, `music`, `use_lens` (citizens), **and F1
`overnight` with actor = a person's userId** — the privacy filter's first
job is excluding person-actor jobs entirely (below).

### Creative — `server/lib/autonomy/creative.js`
`RESIDENT = "concord-resident"` — the account art/music belong to, "not a
person's, and it can't sign in". `publicSources(db)` reads only
`visibility='public' AND scope='global'` DTUs. `keepPiece(...)` stores file +
public media DTU (`privacy:"public"`, author RESIDENT, origin generated,
provenance attached) + `creative_artifacts` row `marketplace_status='draft',
price NULL` — nothing for sale, money-off already true in substrate.
Return `{mediaId, artifactId, fileHash, url:/api/media/<id>/stream}`.
**Honesty consequence:** art/music maker is Concord itself via the resident
account, not a named citizen. Weekly/citizen copy must say "made by Concord
by itself" (provenance.madeBy already says exactly that) — never attribute a
piece to a named citizen who didn't make it, never present RESIDENT as a
person. A resident "citizen page" is a Concord-itself page, labelled so.

### Art cycle — `server/emergent/art-cycle.js`, job `art`, actor RESIDENT
Daily-job gated. Done detail: `{title, prompt, sourceId, look, mediaId,
artifactId, fileHash, url}`; output_id = mediaId. Kept only if real, new,
unwatermarked, ≥512px, non-blank, look-deduped. Provenance (on media DTU,
not run detail) carries idea/image provider+model names — **provider/model
names must never reach Town Square API/UI** (prompt rule); allowlist detail
fields, never return `detail_json` or provenance raw.

### Music cycle — `server/emergent/music-cycle.js`, job `music`, actor RESIDENT
Done detail: plan `{title, idea, genre, key, mode, tempo, form, chords, lead,
bass, drums, sourceId, tune, projectId, mediaId, artifactId, fileHash, url}`;
output_id = mediaId. Studio project saved under RESIDENT. Weekly story:
title/genre/duration + play link `/api/media/<id>/stream`; project link only
if a person can actually open a RESIDENT-owned project read-only — verify,
else media link only, named.

### Use-lens cycle — `server/emergent/use-lens-cycle.js`, job `use_lens`
Actor = named citizen `emergent_id` (longest-waiting, dormant-skipped).
Brain chooses from `LENS_USES` allowlist (7 uses today: astronomy, physics×2,
chem, electrical, engineering, cooking); app computes; worked-example DTU
`visibility public, scope global, ownerUserId null, meta.authoredBy
emergent:<id>`, quality-gated by store. Done detail `{use, inputs, given}`;
output_id = DTU id. This is the named-citizen made thing: citizen page +
weekly story link the DTU, inputs/answer from DTU machine/human fields —
re-verify DTU still public/global at read time (below).

### Tested ideas — solver research, F4 boundary
`server/emergent/solver-research-cycle.js`: actor `concord-solver-research`,
records to `conkay_research_claims` via `persistResearchClaim` (not
autonomy_runs), verdict supported/refuted by arithmetic, DTU published,
failed-to-run recorded unpublished. F5 weekly "tested ideas" reads through
**F4's notebook contract once generational** — builder reads F4 handoff
first; only supported/refuted with a real public DTU/evidence link feature;
`not_computed`/failed never rendered as a verdict. If F4 contract doesn't
expose a public-safe read, F5 names the gap, does not query claims raw
(claims carry model/detail fields).

### Realm councils — `server/domains/realm-council.js` + `lib/council-engine.js`, migration 183
Macros: `open_session / close_session / submit_petition / list_petitions /
cast_vote / tally / lobby / open_sessions`. Registered in `server.js`
(not domains/index). Tables: `council_sessions(id, realm_id, season_id,
year, status scheduled|open|closed|archived, opened_at, closed_at,
agenda_json)` unique `(realm,season,year)`; `council_petitions(id,
session_id, petitioner_kind player|npc, petitioner_id, topic, body,
submitted_at, resolution approved|rejected|tabled|null)`;
`council_votes(petition_id, member_id, vote aye|nay|abstain, cast_at)` PK
`(petition_id, member_id)` — upsert, vote changeable, one row per member.
`petitionRealm` joins open session or waits scheduled; council cycle
(`emergent/concordia-cycles.js runCouncilSessionCycle`) opens sessions with
business, closes stale-season sessions; `closeSession` tallies
(aye>nay approved, nay>aye rejected, tie/none tabled) and applies petition
effects for approved. Realms from `realms(id,name,world_id,...)`.
Brain/Atlas council records (`lib/council-records.js`, migration 554) are a
**different council**: brain sessions are owner-private (`owner_id`),
Atlas actions carry `actor` — neither is Town Square material by default;
weekly council decisions = realm council resolutions only. CouncilRecords
UI exists at `/council` for a person's own sessions; do not reuse its data
path for public weekly.

**Vote defects found in prep, builder must close:**
1. `realm_council.cast_vote` takes `memberId` from input, **no actor check**
   — anyone can vote as anyone, many memberIds = many votes. Prompt test
   "one vote per person" fails today. Fix: signed-in actor required,
   member identity server-forced from `ctx.actor.userId`, supplied
   memberId ignored-or-refused on mismatch (pin both), NPC/citizen votes
   internal-only never through this macro.
2. `castVote` engine checks nothing about the petition: nonexistent,
   closed-session, already-resolved petitions all accept votes (no FKs in
   schema). Fix in engine or town action: petition exists, session open,
   resolution null, vote enum (already), else named refusal.
3. `open_session`/`close_session` macros have no actor check either —
   any caller can close a council and trigger resolutions/effects. Town
   Square must not expose them; builder audits whether to gate the legacy
   macros (admin/internal) — named in handoff either way, never silently
   left as the vote screen's neighbour.
4. `list_petitions` returns `petitioner_id` raw — a player's userId.
   Town read path must project: own petitions show "you", NPC petitioners
   show citizen name + label, other players show "a Concord member" (or
   omit petitioner) — never another person's id/name.
5. Petition submit has no length/rate/idempotency guard: double press =
   two petitions. See migration 559.

### Citizens — `emergent_identity` (migration 039), `lib/citizen-policy.js`
`emergent_identity(emergent_id, given_name, naming_origin, naming_metadata,
current_focus, last_active_at, identity_locked)`. Named citizens are the
use-lens actors. `current_focus`/`naming_metadata` provenance is unverified
for public display — omit from citizen page unless builder proves they
can't carry private interaction content. `emergent_observations`,
`emergent_tasks`, `emergent_activity_feed` are **excluded sources** (may
reference private DTUs/people); citizen page activity = autonomy_runs
actor=citizen allowlisted jobs + NPC petitions/votes only.
Dormancy/creation policy untouched.

### Intensity — `lib/autonomy/daily-job.js`
`CONCORD_AI_INTENSITY` off/idle/low/normal semantics unchanged; Town Square
is read + petition/vote only, starts no autonomous work, adds no job, adds
nothing to lens-uses. Quiet week may simply mean idle/off — copy says what
happened ("nothing was made this week"), never blames or invents a reason;
tries summary (below) distinguishes tried-and-kept-nothing from never-tried
only where runs prove it.

## Home choice: Society, Town Square tab — evidence

**Choose `society` lens, new first tab "Town Square". No 84th app.**
- Society page (`app/lenses/society/page.tsx`, 344 lines) already is the
  NPC-society surface: culture/economy/autonomy/conflict/teaching/persona
  tabs, NorthStarFrame tab idiom, citizen-adjacent data (personas,
  autonomy refusals/dissents). Town Square is where its citizens' made
  things and council decisions belong; petition/vote sits beside conflict.
- World-observatory (837 lines) is simulation mission-control:
  `worldstate.overview/world_detail/connections`, factions/realms/districts,
  15s refresh, admin density, `activeUsers` counts. A newspaper buried in
  telemetry reads wrong and its data (treasury/tax/legitimacy) is
  money-adjacent simulation state, not made things. Realm detail link from
  a petition story to observatory is optional cross-link, not the home.
- Caveats builder handles: society page fires every tab query on load —
  Town Square data loads only when tab active (or becomes default tab and
  others lazy; measure, name choice); society domain macros are World Bank
  `wb-*` (page tabs call culture/entity_economy/autonomy/conflict/teaching/
  persona domains, not `society.*`) — Town actions get their own domain
  `town_square`, registered in domains/index, no wb-* entanglement; economy
  tab Coins/money visuals stay untouched, Town Square shows no prices.
- Look: town newspaper inside society shell — masthead-free (shell owns
  chrome), week edition, story cards with real media, citizen rail,
  council notice board. Distinct from F1 morning screen/F2 tree/F3 line/
  F4 notebook. ≥14px, ≥40px targets, fresh-390 every room.

## Privacy filter design — the hard part, server-side allowlist

One projection module (`server/lib/town-square.js` or similar) is the only
read path; UI never receives raw rows. Rules, each pinned:
1. **Job allowlist:** weekly/citizen made things only from
   `art|music|use_lens` done runs (+ F4 tested-idea contract). Person-actor
   jobs (`overnight`, any future user job) excluded by job AND by actor
   check: actor must be RESIDENT, RESEARCHER (via F4), or an
   `emergent_identity` citizen. A run with a person's userId as actor never
   appears even if job name is spoofed/unknown.
2. **Field allowlist per job:** art `{title,url,mediaId,sourceTitle?}`,
   music `{title,genre,url,mediaId,duration?}`, use_lens
   `{use,given,outputId}` + citizen name. Never `detail_json` raw, never
   prompt/idea text unless builder proves public-safe (art prompt derives
   from public source summary; still omit by default — description on the
   public media DTU is the public text), never provider/model/seed/fileHash/
   diskPath/projectId unless link-verified.
3. **Output re-verification at read:** media/DTU output must still exist and
   still be public/global (media privacy public, DTU visibility public +
   scope global); source DTU title shown only if source still public/global,
   else story stands without source name/link or drops — named behaviour,
   pinned with a made-private-after fixture. Deleted output = story removed
   or "no longer available" honest state, never dead link presented live.
4. **People:** petitioner projection above; voter identities never listed
   (tally counts only, own vote shown to self); brain-council owner
   sessions, Atlas actor, emergent observations/tasks/feed, citizen
   focus/metadata excluded; usernames/emails/userIds of players never in
   any Town payload — deep-scan pin over API responses with planted private
   fixtures (private DTU title, player name/id in petition/vote/run actor).
5. **Citizen labelling:** every citizen name rendered with "Concord
   citizen" label (rail, story byline, citizen page header, NPC petitioner);
   RESIDENT = "Concord itself"; RESEARCHER per F4 label. No citizen
   presented as a person anywhere, including empty/quiet copy.
6. **Counts reconcile:** weekly totals = stories shown + named truncation;
   tries summary counts only allowlisted jobs; no view/like/popularity
   numbers exist — none invented. Featuring order chronological newest
   first until Claude's featuring rule; no quality ranking claimed.

## Weekly / citizen / petition / vote plan

**Actions** (new domain `town_square`, button + Kay same action, server
checks every time): `week` (window + stories + council decisions + tries
summary + truncation), `citizen` (one citizen/resident page newest-first
paginated), `citizens` (rail list named citizens + resident, activity
counts basis named), `petition` (submit, ask-first for Kay — publishing to
a council), `my-petitions` (own petitions + status/resolution/tally),
`vote` (ask-first for Kay, identity forced), `petition-detail` (public
projection + tally + own vote). Realm list for petition form: `realms`
id+name only, honest empty if no realms.
- **Week window:** rolling last 7 days from server now, window start/end
  shown on page ("the week to <date>"), basis named; builder may choose
  calendar week only with timezone stated and boundary pins. Quiet week:
  zero stories + zero decisions → "It was a quiet week in town" + tries
  line if tries happened ("Concord tried N times; nothing was kept" with
  plain reasons grouped, no provider detail) or "nothing was tried"
  if zero runs — three states distinct, pinned. Prior weeks reachable by
  offset param if cheap; else named seam, current week only honestly.
- **Stories:** music play inline/link, picture shown, tested idea verdict
  + evidence link, worked example inputs/answer + DTU link; every story
  links real thing, byline + date + citizen label. Caps: page size with
  "showing X of Y" + more; truncation counts exact (F2 lesson).
- **Citizen page:** header name + Concord-citizen label, activity
  newest-first (made things, NPC petitions, council votes cast as member
  if any — tally context only), pagination exact, unknown citizen =
  not_found, person userId as citizen id = not_found (never a person page).
- **Petition form:** realm select, topic/body length caps plain errors,
  submit → waiting-for-session vs in-open-session truthful state, later
  decision visible in my-petitions + weekly decisions when resolved.
  Idempotent double press (559). Rate limit per person named.
- **Vote screen:** open sessions' petitions public projection, aye/nay/
  abstain press, own vote highlighted, change vote = still one row,
  tally counts live from `council_votes`, closed/resolved = read-only
  decision shown. No lobby UI in F5 (opinion mechanics named seam).

**Migration 559: recommend yes, small.** Recheck free at start (558 is
F4's). Needed for: petition idempotency (`council_petitions` add
`idempotency_key` + unique partial index `(petitioner_id, idempotency_key)`
or receipts table — builder picks, shape-repairing ensure per F2 lesson,
dup-row matrix pin), weekly query index `autonomy_runs(created_at, job,
status)`, decisions index `council_petitions(resolution, submitted_at)`.
No featured table (Claude), no citizen table (identity exists), no vote
table change (PK already one-per-member; identity forcing is code).
If builder proves idempotency another honest way, skip table per prompt —
but double-press pin must pass cross-process, which in-memory won't.

**Files (expected):** `server/lib/town-square.js` (projection+queries),
`server/domains/town-square.js`, `server/domains/index.js` (+register),
`server/domains/realm-council.js` (cast_vote/open/close gating fixes),
`server/lib/council-engine.js` (vote petition/session/resolution checks),
`server/lib/ask-first.js` (+petition/vote), migration 559,
`server/tests/town-square.test.js` (+ touched council tests),
`concord-frontend/components/town-square/TownSquarePanel.tsx` (+test),
`app/lenses/society/page.tsx` (tab mount, lazy). No lens-uses edit, no
daily-job/runs semantics edit, no manifest/Home change (existing lens).

## Independent audit / refinement loop — same bar as F1/F2

Ramaj 2026-12-25 21:26 ET: every thread same generational scrutiny.
**Builder never grades itself.** Per pass: build → live walk → polish →
independent audit (separate agent, read-only probes, adversarial executed
fixtures, fresh acceptance sample) → refinement on named material defects →
defects-only re-audit + fresh sample → loop until generational verdict.
Trivial label minutiae and Claude seams named in handoff, not looped.
Material = privacy leak, fake/invented data, vote/petition integrity,
dead button, false empty/quiet, truncation lie, citizen-as-person.
- **Adversarial privacy pins:** planted private player name/id/title in
  run actor, petition, vote, source DTU made private after, output made
  private/deleted after, brain-session/Atlas/observation fixtures —
  deep-scan every Town API payload + rendered page; citizen label present
  every byline; provider/model/seed/path strings absent.
- **Concurrency/idempotency:** double petition press same/different key,
  cross-process petition+vote, vote change race, tally exact under
  concurrent voters, petition during session close, vote on
  closed/resolved/nonexistent refused, spoofed memberId refused/ignored.
- **Truncation/counts:** week with >page stories/decisions/citizen
  activity — showing X of Y exact, omitted counts by cap named, quiet/
  tried-nothing/kept-nothing three states, window boundary runs
  in/out exact, counts reconcile stories+tries+decisions basis stated.
- **Migration pins:** 559 partial shapes, dup idempotency rows repair,
  index-aware ensure, idempotent re-up, down/up; landed-table edits
  named (council_petitions is landed — additive only).
- **Panel pins:** list/week load failure never false-quiet/false-empty,
  error+retry, stale labelled; vote press states; petition form errors
  plain; media play/show real; citizen navigation; ≥14px/≥40px.
- **Walk exact-final:** dev server VM, TEST accounts + labelled TEST seed
  (citizen, art/music/use-lens done runs with real public outputs or
  honestly seeded records named as TEST, open session petition), desktop
  1440 every room/action: week stories open/play, citizen page, petition
  submit→waiting/open truth, vote→tally→change, my-petitions decision,
  quiet-week state (separate TEST DB or window fixture, never fake UI
  data); fresh-load true-390 new context every room overflow 0,
  representative screenshots webp; polish critique vs walk, exact-final
  rewalk after last fix. Kay ask-first petition/vote action-level pinned,
  chat walked only if brains up, absence labelled.
- **Tests exact counts** every pass: new town suite fail-before, touched
  council/autonomy/citizens suites, frontend panel, lint changed, scoped
  tsc, full tsc owed CI named. Records F5-HANDOFF/LOG/QUEUE-LOG,
  f5.patch + per-pass patches reverse-checked, head/base stated.
- **Stop rule:** generational only when audit fresh-sample thinning near
  zero, privacy/vote pins adversarial-clean, walk exact-final; then F6.
  Seams/trivial named not looped: featuring quality, new citizen acts,
  lens-uses additions (all Claude), lobby UI, prior-weeks archive if
  deferred, generic citizen avatar/name polish, full tsc CI.

## Claude seams
Featuring rule (what counts good enough — until then chronological, all
kept things, no ranking claim); any new citizen act; lens-uses permission
list additions; whether NPC council members should vote autonomously
(today no production NPC vote caster found — petitions table without
person votes; F5 person-vote screen is prompt's answer, citizen voting
is Claude's); lobby/opinion UI; final look/discovery (Town Square tab
vs own route later); print-style safety none. Money off, no prices,
creative_artifacts draft/price-null untouched.
