# Lens dossier — Fashion (The Cleaner's Rail)

Approved look: Cleaner's Rail, maintainer 2026-12-22 17:28 ET
(`~/workspace/lens-redesign/fashion/APPROVED-LOOK.md`,
`concept-cleanersrail.webp` — concept binary held outside repo).
Archive build 2026-12-24 (`80bc0f74e4`, base `1cabdedf5a`) applied
3-way onto stack10 (main `7e00a5dc0`, Voice `ac29bdb5c`) as lens
11/50 Figma-refine, 2026-12-28. Archetype NEW "Closet Rail &
Wear Record": pieces hang with one state in words, bag lifts only
on recorded wear, Today excludes named states — Records custody
and Creative Production distort wardrobe wear. Figma section 11
gated on Starter MCP limit (script saved, no retry). Not ready:
no push/PR, manifest/Home held, independent second walk owed.

## 1. Purpose

Fashion is the user's own rail: every piece hangs in a garment bag
with one state in words — Clean / Dirty / At cleaner / Lent out /
Worn today — derived once server-side so tag and label always agree.
The bag lifts only on a recorded wear. Today builds a rule-based
pick from clean pieces only, with weather basis and exclusions
named. Money is record-only: costs and asking prices are the user's
records in their currency; Concord sells nothing here.

## 2. Layout map

Rooms once: Closet · Today · Log · Plans · Pass on · Friends.
Periwinkle sole action; black rail/hooks, white bags, paper tags;
no masthead, no duplicated rooms/search, no green dots.

- **Closet** — aggregate header (pieces · clean · wears this week),
  one search, category chips with counts, exact "Showing X of Y",
  rail hero of hanging bags (worn-today lifted/tilted, at-cleaner
  and lent muted with state words), selected-piece detail (wears,
  last worn, cost, cost-per-wear arithmetic, lend record), state
  actions, lend form, add-piece form, right rail (today's outfit,
  recent wears, plans, pass-on, friends), export/import, currency.
- **Today** — weather basis panel (Open-Meteo for coordinates given,
  source/coords/fetched-at, or entered temperature labelled),
  rule-based pick with basis/exclusions/missing named, sole
  periwinkle "Wear this today", outfits (wear, Calendar reminder,
  delete), build-outfit form, recent wears.
- **Log** — wear log by month with record/day counts reconciling,
  date move, most-worn, cost-per-wear basis, never-worn. Deleting a
  log line is not offered: wear counts would stop agreeing.
- **Plans** — trip packing lists with live piece states (no packed
  tick claimed — no such record), capsules with target progress,
  lookbooks, wishlist record-only with bought-it convert, moodboard
  and challenge records named, style profile on record named.
- **Pass on** — declutter candidates by stated reasons only (never
  worn, not worn in 180 days, cost-per-wear ≥30 after 180+ days on
  the rail), no resale estimate invented, pass-on listing record
  (asking elsewhere, channel, stated condition), remove record.
- **Friends** — lent-out pieces with person/return date and mark
  back, borrowed records (not counted in closet total) with return,
  share outfit to the Concord feed (piece names visible to signed-in
  members, closet stays private), feed with like/save counts, clone
  a piece record labelled cloned, delete own post.

## 3. Data

Existing substrate preserved and read through existing macros:
items, outfits, wear log, packing, capsules, lookbooks, wishlist,
moodboards, challenges, style profiles, resale records, community
posts. Old fashion panels are unmounted do-not-rewire; their records
are preserved.

New `rail-*` macros in `server/domains/fashion.js`:
`rail-board` (aggregate byState sums to pieces, one display state
per piece, declutter reasons without estimate), `rail-settings`
(operator currency), `rail-wear` (item/outfit, strict date, future
refused, at-cleaner/lent refused naming state/person, same
piece+date dedupes counts unchanged), `rail-state` (lent requires
person, optional return date), `rail-borrow-add/return`,
`rail-today` (clean non-resale pieces only, excluded counts,
missing categories, basis with weather source; not AI, not a
forecast), `rail-weather` (Open-Meteo, coordinates validated,
fetched-at, plain unavailable error), `rail-export` (provenance,
states, wear records, photos as references only), `rail-import`
(dedupe by name, rejected rows named, outfits rebuilt by piece
names), `rail-calendar` (outfit reminder via existing Calendar
dispatch, receipt dedupe, record-only named when dispatch absent).

Ecosystem: Calendar outfit reminder is the counted transfer
(confirmed + deduped in walk). Files via export download
(content-verified). Forecast/Travel/Darkroom/Marketplace are
link-only and labelled as such; weather here is Open-Meteo or
entered, packing lists live here, photos are URLs only, selling is
not open.

## 4. Core actions

1. Add piece → hangs Clean; search/category narrow with exact counts.
2. Record wear → bag lifts, tag reads Worn today; repeat same day
   dedupes, counts unchanged.
3. Mark at cleaner / dirty / lent (person required) → wear refused
   naming the state; Today excludes and names the exclusion.
4. Today pick → basis, exclusions, missing named; "Wear this today"
   records each piece once and refreshes the pick so tags agree.
5. Outfit create/wear (deduped), Calendar reminder confirmed+deduped.
6. Log month counts reconcile; date move recomputes last-worn.
7. Packing/capsule/lookbook/wishlist-convert populated end to end.
8. Pass-on listing recorded as asking elsewhere; no buy/checkout/
   estimate; remove restores the piece to plain rail state.
9. Lend/borrow/return reconcile; share/like/save/clone on the feed.
10. Export download content-verified; import dedupes, probe imports
    with state/wear record carried, rejected row named.

Proof (TEST data, local dev server): exact-final walk 22/22
including fresh-load true-390 every room overflow 0 and zero page
errors; server fashion suites 101/101 (7 new rail honesty pins);
frontend fashion suites 31/31 (6 new rail tests); ESLint 0 errors /
46 any-warnings on touched files; full typecheck not claimed.

## 5. Check specs

- One state per piece: lent/at-cleaner beat worn-today beat
  dirty/clean; tag, label, aggregate and Today exclusion all read
  the same derivation.
- Counts reconcile on stated basis: byState sums to pieces;
  Showing X of Y; log records/days; lent/borrowed aggregates.
- Cost-per-wear only with stated cost and ≥1 recorded wear;
  arithmetic labelled, no value judgement, no valuation total.
- Weather never invented: Open-Meteo with source/coords/fetched-at
  or entered-by-you; provider failure is plain unavailable.
- Resale/wishlist are records; no estimate, no buy/sell/checkout,
  asking total never summed into a balance.
- Sharing posts piece names to signed-in members; lending/borrowing
  notify nobody; clone is a labelled record copy, not the garment.
- Isolation: another user's board is empty; feed owner labels come
  from the server, owner ids are not emitted.

## 6. Known gaps

- Manifest/Home label held for the Home pass; concept binary held
  outside repo for the PR.
- Unsurfaced named: AI stylist/trend/style-quiz panels (profile on
  record shown, re-quiz unbuilt), moodboard + challenge editing,
  outfit collage drag canvas, background removal (external key),
  vision tagging, Met Museum feed panel — old panels unmounted,
  records preserved.
- No packed ticks (no such record), no garment photo upload
  (https URL only, colour bag otherwise — never a stock garment),
  no sold/given-away completion state (archive or remove record),
  wear-log line delete not offered (count integrity).
- Motorised rail / auto-stop is picture only, stated in the UI.
- Clone-from-feed and second-account feed reading are wired and
  pinned by substrate shape but the walk shared/liked/saved as the
  owner; a second-account clone walk is still owed before ready.
- Open-Meteo was reachable in the walk (sourced weather shown);
  provider-down path is pinned by plain-error copy, not live-walked.

## 7. Redesign notes

Concept nits not reproduced: invented London/weather/avatar/names,
duplicated rooms and search, disagreeing counts (128/+86/42/8),
tag-vs-label state conflicts, motorised-rail hardware claim, green
dots beside the sole periwinkle action. First-build fixes from
critique/walk: capsule toggle param (`capsuleId`), declutter
cost-per-wear age-gated to 180+ days so a new piece worn once is
not a pass-on candidate, garment-bag window/tag polish, pick
refresh after wear so tags cannot go stale, resale form reset.
Identity distinct from Creator (amber dashboard) and Voice (putty/
chartreuse instrument): cream/white bags, black rail, paper tags,
periwinkle sole action.

Audit 11-14 pass2 (fail-before 5 new server pins): legacy
outfit-wear/calendar-log/calendar-update share rail-wear guards
(blocked at-cleaner/lent, civil + future dates, same-day dedupe);
outfit/packing/capsule/lookbook/wishlist/social/moodboard names
strict text, ghost/non-string ids refused, duplicate pieces
deduped; numeric fields (cost, price, asking price, target,
temperature) refuse bool/hex/string coercion; rail-today
weatherKind/occasion enums refuse bogus; item-delete withdraws
the piece name/id from the owner's feed snapshot; rail-calendar
time 99:99 refused, a valid time is used; import accounts every
bucket (items/outfits/borrowed/wearLog/settings imported or
rejected by name, unknown buckets named, strict rows).

Standing guards (figma-refine, fail-before pins 5 server + 1
frontend): strict non-string/over-long refusal on rail + legacy
item paths (atomic update), legacy item-wear civil/future/dedupe/
blocked-state, item-delete cleans outfit/packing/capsule refs,
import 200 cap + counts reconcile + lent-without-person rejected,
borrow identical dedupes, Calendar marker/eventId heal exactly-one
(unverifiable receipt not confirmed), generic export provider
excludeStateLeg (own pieces/outfits/borrowed once), inlineError +
railWords humaniser, 40px tap floor. Legacy parity pins updated:
second wear on a distinct day (same piece+date counts once).

## 8. Product Standard classification

**Not ready.** Local held commit only. Stands alone as a closet
rail with real records, honest empty states, stated bases and no
fake data; record only. Remaining gates: push choice after Home/
stack clears, concept picture in PR, maintainer merge/deploy, then an
independent live second walk on desktop + fresh-load 390px,
including second-account feed clone. Until then every claim above
is local-walk proof only.
