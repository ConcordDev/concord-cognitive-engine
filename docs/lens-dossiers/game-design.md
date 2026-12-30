# Lens dossier — Game Design

## 1. Purpose
Prototype a game on a slate playmat: design summary and core loop,
greybox level painting, economy balance from design values, story
branching, recorded playtest runs on a numbered score track, and
export of the whole prototype.

## 2. Layout map
The Prototype Box (approved look 2026-12-22 17:31 ET). Slate
neoprene mat, greybox tiles, lilac sole action. Rooms once:
Design · Level · Economy · Story · Playtest · Export. Numbered
score track strip under the rooms on every screen: ◆ finish,
✕ died, □ quit, ◷ timeout, dashed slot = not recorded.

## 3. Data
Per-user projects: game (title/genre/platform/pitch, title also in
game_designs row), GDD sections, mechanics, entities (prototype
HP/DMG/SPD), loops with step deltas, narrative nodes/links,
levels (layers of tiles, custom tiles, collision config),
playtest runs, plus assets/animation/behaviors/collab records
from the old workbench (preserved, unsurfaced here). New box
macros: box-board (counts reconcile, tile counts from placed
tiles, playtest aggregates from recorded runs), box-export/
box-import (dedupe by importedFrom, invalid refused whole,
playtest runs do not travel), box-calendar (confirmed + deduped).

## 4. Core actions
Create prototype → design doc/mechanics/entities → create level,
paint greybox cells (each tap saved server-side) → economy:
balance table, balance report, loop net from step deltas →
story nodes/links + graph check → Playtest this level → record
run outcome/minutes/deaths/collected → marker drops, scoresheet
reconciles → export/import JSON, Calendar playtest reminder.

## 5. Check specs
- Marker drops only on a recorded run; finish/death/quit/timeout
  distinct; empty slot is not recorded, never quit. Deaths tally
  = sum of recorded deaths; outcomes sum to runs.
- Collectibles/hazards counted from placed tiles; collected only
  from recorded runs. Counts reconcile: shown + "+N more —
  search"; project/level/run totals agree across rooms.
- No masthead version, invented project names, or unverified
  "saved locally" — saved state only from server responses.
- Economy figures labelled prototype numbers (design values);
  measured numbers only from recorded runs. No monetization or
  revenue model — selling is off, projections would be invented.
- Hazard tile colours are greybox content, not a second action
  colour; lilac is the sole action.

## 6. Archetype + inventory (lens 16/50, Figma refine)
NEW archetype **Greybox Mat & Score-Track Record** — earned:
marker drops only on a recorded playtest run, collectibles
counted from placed tiles, economy labelled prototype numbers.
Generic creative-canvas/task archetypes distort that purpose.
Standardize language, not experiences; Prototype Box identity
(slate mat, greybox tiles, lilac sole action) distinct.
111 macros registered; PrototypeBox wires 21 directly
(box-board/export/import/calendar, game-create/delete, gdd-add,
mechanic-add, entity-add, level-create/paint, loop-create/
delete/step-add, narrative-node-create/delete/link-add/graph,
balance-report, playtest-record/report) and the page additionally
probes game-list as its admission-gate warm-up — 22 literals
total, unsurfaced 89 named by family:
calculators mechanicsAnalysis/playerFlow/narrativeBranch/
monetizationModel (selling off), game-get/update (board/
create/delete cover; game-list is the page probe above), gdd/mechanic/entity update+delete,
tile-palette/list/create/delete, level list/get/update/delete/
layer/object/resize/duplicate/export/autotile/collision,
gdd-reorder, entity-field/enum, loop-list/analysis,
narrative-node-list/update/link-delete, game-export/dashboard,
runtime-compile, playtest-enter/exit/status/list/clear,
asset/animation/behavior families, collab family,
building-publish/remove/list-mine, asset-fuse, scene-save/load.
Records preserved; new UI writes strict (below).
Standing family: strict/atomic no coercion on UI-called writes
(object text, bool/hex/string numbers, fractional/negative
stats, bogus enums/outcome, ghost tile refused not erased,
paint-batch atomic), legacy stored records read byte-preserved,
identical dedupe (gdd/mechanic/narrative-link/import hash),
import 2MB/500 caps (buckets, story nodes/links, loop steps,
placed objects) + nested strict rebuilt-from-validated-fields
(descriptions, node body/x/y, link label, tiles vs built-ins +
imported custom tiles with no built-in collision and no reserved
`__proto__`/`constructor`/`toString` id, tileSize/
orientation, enums/customTiles/autotile shapes, step resource,
object entity refs remapped, object props copied onto a
null-prototype map so reserved keys stay data, never dropped;
junk refuses whole) + reconcile
by name (unknown buckets, rejected links), legacy board
tolerance (loop without steps, unknown outcome bucket so
outcomes sum to runs, non-numeric tallies excluded never
concatenated, tile counts in a null-prototype map so legacy
reserved custom tiles count numerically and sum to placed,
ghost tiles excluded + named, board/export reads
normalise on a clone — stored record byte-preserved), delete cleanup (game delete
clears all buckets+receipts+session; entity delete unbinds
objects), Calendar heal exactly-one per game+date+time regardless of
title (civil date + real time, 30-min end rolls to next date
past midnight, unverifiable receipt not confirmed), generic export provider
excludeStateLeg (own prototypes once, counts only, no pitch/
importedFrom/receipts), inlineError + humaniser, dirty guard over every form field,
390 mat before palette rail. Legacy pins updated to strict
contract by name (game-design-lens-macros, restart).
Figma section 16 gated on Starter MCP limit; one-shot
duplicate-guarded script saved in lens folder, not retried.

## 7. Known gaps
- Playtest is record-what-happened, not an in-box playable
  runtime (runtime-compile/playtest-enter exist server-side;
  old runtime panel unmounted). No collab/assets/animation/
  behavior surfaces in the box; records preserved.
- Level painting is tap-per-cell; no drag paint, autotile UI,
  object-layer placement, or collision editor in the box.
- Atelier/Liner Notes/Concordia/Local are link-only neighbours;
  Calendar + Files counted. Manifest label held for Home pass;
  concept binary outside repo.

## 8. Redesign notes
Concept nits not reproduced: "v0.9.4" masthead, invented
Tidal Relay/Crate & Coil/Ashen Hollow and avatar, unverified
"Saved locally", contradicting level/run counts, garbled score
track numbering, quit/not-recorded conflation, deaths tally vs
X marks mismatch, coins vs visible collectibles, duplicated
rooms in icon rail.

## 9. Product Standard
**Not ready.** 16/50 local-held on the Figma-refine stack;
ready requires Figma section 16, split PR in cadence,
merge/deploy by maintainer, and an independent live second walk
desktop + fresh-load 390px. Shell masthead is shared
NorthStarFrame (held, not lens-owned); main's +New design
header/N focus and UnlessVisitor preserved.
