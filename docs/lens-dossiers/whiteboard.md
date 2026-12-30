# Whiteboard — The Glass Wall dossier

## 1. Identity and approved look

Whiteboard is **The Glass Wall**: frosted-glass canvas in pale blue-grey
daylight, sketch lane converting to clean flow across a dashed boundary,
liquid-chalk stickies, and teal-green as the sole primary action colour.
Option C was picked by maintainer on 2026-12-22 09:14 ET; the v2 concept
(`concept-glasswall-v2.webp`, cleaner and more advanced at his direction)
was **approved on 2026-12-22 09:20 ET**. The concept is a layout
target only — its invented board content, initials, presence circles,
128-of-340 vote and duplicate winner card are not data and are not
reproduced. There is one winner source: the recorded tally.

Signature: the **winner is circled in teal only when the recorded tally
has a unique maximum**. Dots appear only when a vote is recorded; one
vote per person, changing it moves the dot.

Archetype (Figma refine, lens 6/50): **Facilitated Canvas &
Decision** — spatial sketch-to-clean conversion plus one-dot workshop
decision; Creative Production authoring (Docs) would distort facilitation.

Rooms, once each: **Boards · Canvas · Workshop · Shared · Templates**.
No new font was added; system sans with serif-italic sketch words.

## 2. Product job and standalone use

A person who has never heard of Concord can create boards (blank or from
scaffold templates), place stickies/shapes/text/frames on a sketch lane,
convert keepers to clean flow, drag and edit elements, save explicitly,
keep and restore versions, comment and resolve pins, run a workshop vote
with a real timer, group stickies by shared words with a labelled summary
draft, share a copy with named participants or grant view/edit access,
search, and export/import boards.

The Canvas room is the concept hero: tool rail, glass canvas with the
Sketch → clean flow boundary, right rail Workshop vote / Versions /
Comments, and one plain next-step bar whose sole primary is Save board
while dirty or Make cards when a unique winner exists.

## 3. Data model, provenance, and legacy preservation

The redesign adds `glass-*` macros in `server/domains/whiteboard.js` over
the existing substrate: per-user boards (`scene.elements`), shared boards
with participants, platform-ACL grants, presence pings and templates read
through the glass board/detail. A per-board glass record adds versions,
comments, one-vote-per-person votes, timer and Projects/Calendar receipts.
Legacy elements the Glass Wall cannot represent losslessly — freehand
strokes with points, connectors with endpoints, blank legacy stickies,
unknown kinds, extra geometry, id-less elements and duplicate-id
occurrences after the first — are **legacy-preserved** (AUDIT-1 P1,
AUDIT-2 pass 3): shown read-only as "kept as-is from old canvas" under
unique non-colliding synthetic view ids where the original has no usable
id, excluded from the glass save set, and carried byte-for-byte through
rename via the exact detail payload, save (even when the payload omits
them), version snapshot/restore and export. They are not vote options. Glass-native elements (`kind`/`type`, `text`/`label`,
`w`/`width`) normalize on read.

Counts reconcile on a stated basis, rendered in the UI header:
boards/elements/stickies/open comments/votes count live own boards,
trash counted separately, shared boards and boards shared with you
listed apart with their own element/vote counts. Tally bars sum to total
recorded votes; the denominator is real accounts who can open the board
(owner, validated participants and grantees — invented ids never count).
Presence counts only real pings inside 30 seconds.

Old WhiteboardStudio/workbench/collab/moodboard panels remain in
`components/whiteboard/` unmounted (do-not-rewire in the route shell).
Their records are preserved where a surface is unsurfaced below. No
shared menu, top bar, Home, manifest or shared hooks were touched;
manifest label/tier is held for the Home pass.

## 4. Honesty, privacy, and safety boundaries

- Form-first boards: title required, duplicate live titles refused, no
  silent Untitled accumulation. Templates are scaffold frame labels only,
  named as such; no ideas, votes or counts are written for you.
- Explicit save only. Unsaved edits are labelled as only on this glass;
  no autosave or unverified "Saved" indicator is claimed. Save validates
  element kinds, words (blank stickies/shapes refused), ids and
  position/size bounds; a refused save changes nothing.
- Versions keep the saved canvas only (save is disabled while dirty in
  the UI and the server snapshots stored elements); restore first keeps a
  Before-restore copy, so restoring never silently destroys wording.
- Votes land only on real stickies of a board the caller can open.
  Shapes/frames are not vote options. One vote per person; re-voting
  moves the dot. Tie or zero votes means no winner is claimed and Make
  cards refuses rather than inventing one.
- Comments pin to real elements or the whole board, resolve/reopen keeps
  the words, and notify nobody.
- Grouping is deterministic shared-word overlap on this server, labelled
  "not AI — check before using"; nothing moves or saves. The summary is a
  draft quoting stickies and recorded votes; it joins the board only as
  an unsaved edit the person reviews and saves.
- Timer remaining time derives from the server end time; stopping clears
  it. No animated countdown is presented as server truth.
- Sharing validates every named participant against real accounts (user
  id or username) on every path — glass-share, legacy share-board
  (create and promote; empty list is the owner-only session copy) and
  named ACL grants; invented or non-string names refuse with nobody
  added and no copy made, sharedWith counts other real people once, and
  pre-validation ghost participants are excluded from participant lists
  and counts (shared-list summaries included) and pruned on re-share,
  which adds people and never silently removes existing participants.
  Sharing a copy adds named participants immediately — a real edit grant,
  labelled as such, not a link; nobody is notified. The private original
  stays the owner's. Named ACL grants keep view/edit semantics: view-only
  grantees are refused at every write with the reason stated, and knowing
  a board id is not membership. Presence is aggregate counts from real
  TTL pings; no cursors are drawn from invented positions.
- Delete is soft with exact-title confirmation; trash restores whole,
  shared copies unchanged, and restore refuses a live title collision.
  Duplicate copies elements only — votes, comments and versions stay
  with the original. Export carries provenance and excludes
  participant/voter identities (votes as aggregates); search and the
  generic lens export include boards shared with you (granted) alongside
  own/shared, each exactly once; the provider carries boards, versions,
  comments, tally, calendar and cards summaries exactly once with the
  raw state leg excluded. Import dedupes by title, rejects over-cap and
  non-string rows by row so counts reconcile to the row total, and
  imported boards carry no votes/comments/versions. Legacy
  board-duplicate/share-board titles (explicit, promote-path and derived
  "(copy)" titles that would exceed 80) and legacy timer-start labels /
  non-numeric minutes refuse rather than truncate or coerce. Identical version
  saves and identical open comments dedupe; re-sharing adds people only
  and never overwrites shared edits; Calendar dates are civil-valid, the
  session block is placed at the caller's named local time (not fixed
  09:00Z), and a stale confirmed session heals exactly one. Non-string
  or over-long titles/labels/words refuse on every glass path (never
  "[object Object]", never silent truncation); absent lane/colour take
  named defaults (sketch/yellow) stated in the result note. Cards
  receipts are re-verified against Projects before the ref is claimed
  (a deleted card heals by re-send), and concurrent make-cards/calendar
  calls are serialized so they cannot duplicate. Version restore keeps
  the list capped at 50; shared/granted renames refuse owner title
  collisions; view-only inputs are disabled so no unsavable dirty state
  can form. Dirty drafts survive
  unrelated reloads, board switch asks first, restore is held while
  dirty, and every frontend call is an inlineError spec. Cross-user
  isolation is pinned.

## 5. Ecosystem connections

Counted connections: **Projects** and **Calendar**. "Make cards" sends
the unique winning sticky through the existing `projects.project-create`
/ `projects.task-create` dispatch (creating the named project only as the
operator directed, or using their existing same-name project and saying
so), stores the task receipt with board/vote provenance in the task
description, re-verifies the receipt against `projects.task-list` on
re-send, and dedupes or heals. "Session in Calendar" calls
`calendar.events-create` at the named local time, stores the event id,
dedupes by date plus time plus title, and claims no push reminder;
absent/failed dispatch is explicitly record-only. Footer links to
Projects, Docs and Calendar are real links; Docs remains link-only.

Link-only, labelled and not counted: Write-up in Docs (nothing copied
automatically) and Export to your computer via the provenance download.

## 6. Unsurfaced and unbuilt, named

Unsurfaced with records preserved where they exist: freehand pen strokes
from the old canvas model, publish-as-blueprint, reactions, presentation
build, connector/embed/frame macro panels, AI cluster/summarize/generate
macros, vision/shape-detect/layout analysis, ops/CRDT sync, raster export
planning, and the old studio/workbench/collab/moodboard panels.

Unbuilt, named in the UI footer: freehand pen drawing in the Glass Wall,
image uploads, realtime co-editing cursors beyond 30-second presence
pings, AI board generation or AI summaries, and signed-out board viewing.

Held shared items: manifest label/tier/icon for the Home pass; concept
picture binary for a later PR (`concept-glasswall-v2.webp` in the
approved-looks package).

## 7. Verification

Pins-first server honesty suite:
`server/tests/whiteboard-glasswall-honesty.test.js` — 23 tests covering
empty aggregate/create/template/isolation, explicit-save validation and
lane/kind counts, version restore, comments, one-vote tally/winner,
Projects cards + Calendar dedupe, timer/cluster/summary honesty,
share/export/import, soft delete/trash/duplicate, and the AUDIT-1 pass-2
pins (legacy preservation, real-user share/counts, strict
non-string/over-long refusal, granted search/export, cards re-verify +
concurrency, aggregate basis, Calendar local time, restore cap, shared
rename collision), each fail-before on dc861f976; plus AUDIT-2 pass-3
pins (legacy share-board real-user validation/counts/shared-list,
duplicate/share/timer truncation-coercion on all paths, id-less +
duplicate-id legacy rename via detail payload), fail-before on
09ad7297c.

Frontend suite: `concord-frontend/tests/whiteboard-glasswall.test.tsx` —
rooms, sketch/clean lanes, winner from tally, dirty-save honesty,
Workshop/Shared/Templates honesty copy, aggregate basis/minimap/footer
links, view-only disabled inputs, and legacy kept-as-is rendering;
existing whiteboard panel suites remain for the unmounted panels.

Live proof is recorded in `~/workspace/lens-redesign/OVERNIGHT-QUEUE-LOG.md`
with exact walk/test counts, screenshot paths, base/head and held items.
Readiness remains **Not ready** until a later push choice after Home/stack
clears, maintainer merges/deploys, and an independent live second walk passes on
desktop and fresh-load 390px.

## 8. Product Standard classification

Classification: **standalone workshop canvas, record only**. One identity,
rooms once, sole teal action colour, honest empty/dirty/tie states,
server-confirmed winner/save/version signatures, traceable counts,
provenance on cards/calendar/export/import, named unsurfaced substrate,
and no invented boards, votes, presence, summaries or access. It is not a
realtime co-editor, AI generator or public board host, and must not be
described as one. Final classification for release remains **Not ready**
pending merge, deploy and independent live proof as stated above.
