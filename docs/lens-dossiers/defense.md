# Defense lens dossier — Military Operations & Readiness

Approved look: Military operations & readiness v2, 2026-12-22 18:11 ET (concept-military-v2). The v1 Operations Table / sand table was rejected
2026-12-22 18:06 ET: "Needs to make more sense defense think military."
Local held build 2026-12-24; Not ready until push choice after Home/stack
clears, merge/deploy, and an independent live second walk passes
desktop + fresh-load 390px.

## 1. What it is

A battalion staff board for a unit staff, ROTC/JROTC program, veteran or
military-history group, or planner who wants one honest readiness picture
from records they enter: chain of command and personnel strength left,
record-derived readiness pillars and selected-unit phase centre, orders /
equipment / logistics / comms / intelligence right. Olive drab and charcoal,
sand text, stencil-like uppercase headings, kind guidon chips (HQ/CO/PLT/DET)
derived from unit records, status in words, and one signal-amber action:
"Confirm update", under the verbatim caption "A unit's status changes only
when an update is confirmed — nothing changes on a guess."

It is not an official command system, readiness determination, intelligence
assessment, secure communications system, or classified record. That boundary
stands above every room: "Planning aid — not an official command system. Do
not enter classified information. Saving, acknowledging, or confirming an
update here transmits nothing to any unit or command system." No classified
markings, targeting, enemy imagery, official insignia, green status dots, or
invented battalion identity are rendered. Money, buying, selling, and payouts
are off; contracts are read-only public award records.

## 2. Rooms

Dashboard · Units · Personnel · Equipment · Training · Orders · Logistics ·
Intelligence · Contracts, once.

- **Dashboard** is the staff-board hero: chain of command ordered
  headquarters → company → platoon → detachment, commander / First Sergeant
  or "not recorded", assigned vs authorized and fill only where authorized
  is stated, unassigned personnel named; personnel strength by availability,
  role/MOS aggregate with proportional bars, and rank as recorded; overall
  readiness in words with four pillar cards (Personnel, Equipment, Training,
  Logistics), each percentage beside its exact numerator/denominator basis;
  selected unit with Prepare → Train → Deploy → Sustain → Redeploy chevrons,
  phase select, sole amber Confirm update, caption, and personnel /
  equipment / training unit cards; training next by recorded date; right rail
  orders with Acknowledged/Awaiting ack words, equipment by fleet with
  availability bars, logistics by category/status, comms log, intelligence
  watchlist with source/date, and the contracts entry.
- **Units** records headquarters/company/platoon/detachment/other units with
  parent, commander, First Sergeant, authorized strength (blank = not
  recorded), and phase; edit, dashboard select, and arm/confirm delete.
  Deleting a unit preserves personnel/equipment records naming it; they then
  read as unassigned to a unit record.
- **Personnel** is a searchable roster (name, rank, role/MOS, unit,
  availability) with the availability equation, role/MOS aggregate, and
  add/edit/delete. Rank and role/MOS are operator-entered words; no
  authorization table or face wall is invented.
- **Equipment** records designation, type (vehicle/aircraft/vessel/weapons
  system/sensor/comms), status, optional operator-recorded readiness,
  assigned unit, and optional coordinates. Blank readiness stays "not
  recorded", never 100 by default; blanking readiness or coordinates on edit
  explicitly clears the recorded value. Deadline is named not a recorded
  status; maintenance/decommissioned are the recorded non-operational states.
- **Training** records title, unit, kind, optional date, status, and note;
  mark complete/cancelled, edit/delete, and send a dated scheduled record to
  Calendar. Undated records list honestly and are refused by the Calendar
  transfer rather than dated by guess. Tasks-to-standard and qualification
  currency are named not recorded, so no standard is certified.
- **Orders** holds OPORD/FRAGO/WARNO/other planning records with issuer,
  issue time, body, acknowledgement state/time/note, edit (preserving issue
  time and acknowledgement), acknowledge, and delete; the comms log
  (channel, sender, precedence, message, acknowledgement, edit/delete); and
  mission tasks by phase with owner, start offset, duration, one recorded
  dependency, derived "Waiting on" state, status transitions, edit, and
  delete. Saving, acknowledging, posting, or confirming here transmits
  nothing.
- **Logistics** records supply requests by item, quantity, category,
  priority, destination, and requested-by; confirmed advance requested →
  approved → in transit → delivered, cancel, edit (preserving status/history),
  delete, category aggregate, and full status history. Days of supply and
  supply classes are named not recorded fields, so none are derived or shown;
  no requisition is submitted anywhere.
- **Intelligence** is an operator watchlist: name, category, severity,
  region, source, note, optional coordinates, history, escalate/de-escalate,
  close/reopen, edit (including explicit coordinate clear), and delete.
  Severity changes are labelled operator record changes, not intelligence
  assessments. The common operating picture is a labelled schematic plotting
  only explicit markers and equipment/watchlist records with recorded
  coordinates; unmapped records are counted and listed in their rooms, never
  placed by guess. Markers carry operator-chosen kind/affiliation and move
  only when their recorded coordinates are edited; there is no terrain, live
  tracking, targeting, or enemy imagery.
- **Contracts** searches live USAspending.gov Department of Defense awards by
  keyword and award type only when the operator searches. Results show
  recipient, amount, award id, agency/sub-agency, period, NAICS/PSC, place,
  and description as reported, with source, fetch time, search window,
  registry-reported matching total where returned, and the page-sum basis:
  the returned page only, sorted by amount descending, never a program total
  and never a claim that a contract supports this unit. Failure is plain
  "USAspending unavailable" with no host/status/environment echo.

## 3. Where the numbers come from

One aggregate, `readiness-board`, over this account's Defense records only:
units, personnel, assets, training, orders, threats/watchlist, supply, comms,
mission tasks, and explicit COP markers. Counts reconcile on stated bases:

- Personnel pillar = available ÷ all personnel records.
- Equipment pillar = operational/deployed ÷ in-service equipment records
  (decommissioned excluded). Mean recorded readiness is over numeric
  readiness values only, with recorded/missing counts printed; no recorded
  values means mean readiness is not recorded, never a default.
- Training pillar = complete ÷ non-cancelled training records.
- Logistics pillar = delivered ÷ (delivered + open supply requests),
  cancelled excluded.
- Overall = unweighted mean of pillars that have records. Missing pillars
  are excluded and named; with no records overall is null and the board says
  "No records — readiness cannot be derived" with no percentage.
- Pillar/overall words: ≥85 Mostly ready, ≥65 Ready with gaps, ≥40
  Stretched, <40 Not ready on these records, null No records — not rated.
- Unit fill = personnel records naming the unit ÷ authorized strength only
  where the unit record states authorized; blank authorized means fill is
  not rated. Authorized total sums only units stating it, with the
  stating-units count printed. Unit equipment/training percentages use
  records naming that unit on the same bases as the pillars.
- Role/MOS and rank aggregates count personnel records as entered; equipment
  fleet rows count asset records by type/status; logistics categories count
  supply requests; watchlist severity/status counts count watchlist records;
  orders awaiting ack, comms unacknowledged, tasks complete, markers, and
  unmapped equipment/watchlist counts are direct record counts.
- Derived COP pins for equipment/watchlist carry affiliation "unknown"
  because those records do not state affiliation; only explicit markers carry
  an operator-chosen affiliation. A null/blank coordinate never becomes 0,0.
- Contract amounts and totals are USAspending-reported values for the stated
  filtered window; the page sum is arithmetic over the returned page only.

## 4. Honesty boundaries

- Planning aid only. Nothing saved, acknowledged, posted, advanced, or
  confirmed here is transmitted to a unit, command system, radio net, or
  requisition system, and the UI says so at the banner, in room copy, and in
  notices. Confirm update changes the selected unit's recorded phase only;
  choosing the current phase is an explicit no-change notice.
- Do not enter classified information. New comms posts are recorded
  unclassified; a legacy/operator classification label, if present on an old
  record, is shown only as "label as recorded (operator label, not a
  classification determination)". The board is not a secure comms system.
- Readiness is a planning derivation from operator-entered records, not an
  official readiness determination. Missing records produce "not rated", not
  a guessed percentage; authorized strength, MOS authorizations, equipment
  deadline, days of supply, supply classes, tasks-to-standard, and
  qualification currency are absent fields and are named absent rather than
  filled.
- Watchlist severity never floats free of provenance: source is shown as
  recorded or "not recorded", with added date, region, note, coordinates or
  unmapped state, and history. Escalation is a record change, not an
  assessment. No targeting or enemy imagery is rendered.
- The schematic map plots recorded coordinates only. It claims no terrain,
  route, live position, or affiliation for derived pins. Unmapped records are
  named by count and remain visible in Equipment/Intelligence.
- Orders/comms/supply/task edits preserve the provenance that matters:
  order issue time and first acknowledgement stand; comms acknowledgement
  stands; supply status/history stand; task status stands; threat status and
  history stand. Deletes arm/confirm with consequences.
- External contract data is sourced or plainly unavailable. Search does not
  run until requested; nothing is pre-filled or cached as current. The
  registry total, when returned, is labelled as reported for the filtered
  window and distinguished from the one sorted page shown.
- Concept render inventions are not reproduced: "2ND BATTALION" masthead,
  invented unit/dates/JRTC rotation, OPORD/FRAGO numbers, contract
  amounts/dates, MGRS grid, footer version, wrong guidons (Charlie/HHC both
  "A"), Alpha commander rank disagreement, aviation MOS rows in an infantry
  battalion, garbled training-calendar dates, amber phase/bars/tabs/links,
  green comms dots, and "Saved to audit log 0800Z". Concept counts and
  percentages were layout only, never data.

## 5. Ecosystem connections

Calendar is the counted connection: a dated scheduled training record sends
one populated event through the existing `calendar.events-create` dispatch —
title `Training: <title>`, kind/unit/status/note as recorded, provenance as a
Defense readiness-board training record, and the planning-aid boundary —
verified in Calendar `events-list` during the walk and deduped on resend via
the stored calendar event id. The recorded training date is the date basis;
the event's clock placement is a Calendar placement convention, not a
recorded start time, and no start time is claimed in Defense. Dateless
training is refused.

Atlas terrain and Calendar beyond that transfer are link-only and labelled
as such in the footer. Messages comms is named not wired: comms posts are
board log records and nothing is transmitted. Export is a
`concord-defense-readiness-board` JSON of all record lists with provenance
(operator-entered planning records, not an official command record, do not
add classified information); the downloaded file was content-verified in the
walk, and import dedupes by record id, never overwrites, and refuses the
wrong kind.

## 6. Substrate classification

Wired: `readiness-board` aggregate; unit upsert/delete; personnel
upsert/delete; asset upsert/delete; training upsert/delete; order
upsert/ack/delete; comms post/update/ack/delete; mission-task
add/update/delete; supply request/advance/update/delete; threat
add/escalate/update/delete; COP marker add/update/remove; USAspending DoD
contracts; readiness export/import; readiness Calendar training transfer.
Edit parity is surfaced for units, personnel, equipment, training, orders,
comms, mission tasks, supply, watchlist, and markers, including explicit
blank clears for equipment readiness/coordinates and watchlist coordinates.

Unsurfaced, named in the footer: `threatAssessment`, `readinessScore`,
`incidentResponse`, and `resourceAllocation` artifact calculators — strict explicit-input calculators superseded by record-derived pillars;
`readinessScore` weights remain pinned server-side. Individual read macros
`asset-rollup`, `threat-board`, `personnel-roster`, `supply-board`,
`comms-log`, `cop-map`, `mission-plan`, and `activity-feed` are superseded by
the `readiness-board` aggregate over the same records, so no second count
basis is shown. Older Defense panels (workspace, asset readiness, COP, comms,
contract search, dashboard stats, action panel, event feed, logistics,
mission planner, personnel roster, resource allocation, threat board) are
unmounted; their records are preserved and surfaced above. No shared
menu/top bar/Home/manifest/shared hooks touched; no new font; record only.
Held for later PR: manifest/Home entry and concept binary transport.

## 7. Proof

Pins first: `server/tests/defense-readinessboard-honesty.test.js` (9) —
empty board rates nothing; populated pillars reconcile (personnel 75,
equipment 50, training 50, logistics 50, overall 56 Stretched) with unit
fill and account isolation; asset readiness unrecorded is null and rollup
unknown, never default 100; authorized blank stays unknown, training date
validated, order acknowledgement transmits nothing and first ack stands;
threat source recorded with safety/basis boundaries; export/import dedupe,
provenance, wrong kind refused; Calendar dateless refusal, dedupe, and
planning-aid text; explicit blanks clear equipment readiness/coordinates
while omitted fields retain them, edit parity across threat/task/supply/
comms/marker, headquarters-first chain order, derived COP affiliation
unknown; contracts source/window/page-sum basis and plain failure.
Frontend `tests/defense-battalionboard.test.tsx` (4) — rooms once,
planning-aid/classified banner, signature caption, pillars with basis, fill,
sole amber enabled Confirm update, honest empty board, contracts not loaded
until searched, intelligence schematic/unmapped/source provenance; page shell
contract rewritten in `tests/defense-lens-states.test.tsx`.

Exact-final populated TEST walk on the VM dev server, 21/21, errors=[]:
empty honest dashboard with no invented battalion/readiness → HQ + Alpha
(authorized 4) + Bravo (authorized blank) → personnel assigned/available/
leave/unassigned with role/rank aggregates and delete arm/keep → equipment
operational readiness recorded + maintenance readiness blank/unmapped →
explicit blank clear of readiness/coordinates and restore by edit → training
complete + scheduled dated → Calendar verified in events-list and deduped →
order record/ack/edit preserving acknowledgement → comms post/ack/edit
preserving acknowledgement and unclassified label → mission-task dependency
waiting, edit owner/duration/start offset, dependency completion → supply
delivered/open with confirmed advances, edit requested-by/destination/
quantity, history and days-of-supply boundary → watchlist source/date,
escalate, edit source/note, marker plot/edit, schematic with unmapped named →
dashboard pillars/overall/fill/chain/orders/equipment/logistics/comms/
watchlist reconcile → Confirm update phase train → deploy as sole amber →
USAspending contracts sourced with fetch/window/page-sum basis → export
download content-verified (3 units, 4 personnel, 2 assets, 2 training,
1 order, 1 threat, 2 supply, 1 comms, 2 tasks, 1 marker) → import deduped →
fresh-load true-390 new context every one of 9 rooms overflow 0 with mobile
screenshot inspected → zero page errors. Screenshots, concept side-by-side,
and critique in the build evidence folder (`screenshots/`,
`CONCEPT-CRITIQUE.md`, `walk-final.log`).

Relevant suites: server 102/102 across 8 defense/HR-defense suites (26
suites reported by the runner), frontend 25/25 across 10 suites, ESLint
0 errors / 2 warnings (set-state-in-effect load/phase-draft pattern); full
typecheck not claimed (targeted `tsc` OOMed under VM memory pressure during
the build and is not used as proof).

## 8. Product Standard classification

Standalone planning product: a small unit staff, school program, or
military-interest group that never heard of Concord can record units,
people, equipment, training, orders, supply, comms, tasks, and watchlist
items; see readiness derived only from those records with every basis
printed; confirm phase/status changes as records; plot recorded positions
schematically; send dated training to Calendar; and read sourced public DoD
award data — with absences labelled instead of filled. It deliberately does
not command units, transmit orders or messages, assess intelligence, track
live positions, certify training standards, submit requisitions, or hold
classified information; those boundaries are printed in the product, not
buried. Classification: **deep record/readiness planning product with sourced
external contract data; not an official command system, readiness authority,
intelligence system, secure comms system, or classified record. Not ready**
until push/merge/deploy and an independent live second walk.

## 9. Refinement hardening and inventory (lens 30)

Inventory: 46 actions. Wired/surfaced 34: readiness-board,
readiness-export, readiness-import, readiness-calendar-training,
usaspending-dod-contracts, unit-upsert, unit-delete,
personnel-upsert, personnel-delete, asset-upsert, asset-delete,
training-upsert, training-delete, order-upsert, order-ack,
order-delete, comms-post, comms-update, comms-ack, comms-delete,
mission-task-add, mission-task-update, mission-task-delete,
supply-request, supply-advance, supply-update, supply-delete,
threat-add, threat-escalate, threat-update, threat-delete,
cop-add, cop-update, cop-remove. Unsurfaced 12, named in the
footer: threatAssessment, readinessScore, incidentResponse,
resourceAllocation (strict explicit-input artifact calculators
superseded by record-derived pillars), asset-rollup, threat-board,
personnel-roster, supply-board, comms-log, cop-map, mission-plan,
activity-feed (individual reads superseded by the readiness-board
aggregate over the same records, so no second count basis shows).

Hardening: placeholder identities (anon/anonymous/guest, spaced or
cased, non-string) never read or write a per-user bucket —
signed-out board/lists are empty, stateful actions and export
refuse, legacy placeholder rows are unreachable. Strict
no-coercion inputs: text must be text within its cap (never
truncated), enums must be listed values (empty refuses), numbers
must be finite numbers in range with whole numbers where counted,
dates must be real calendar dates, coordinate pairs arrive
together (partial single-axis marker edits retain the other axis),
unknown upsert ids refuse instead of silently creating, duplicate
unit names refuse (assignment is by unit name), and every update
validates before it mutates. Lifecycles: supply advances one
confirmed step with delivered/cancelled final; training
complete/cancelled final; order/comms acknowledgements first-stands;
watchlist escalation at the cap or while closed changes nothing;
a mission task cannot complete over incomplete dependencies and
dependency cycles/self/unknown references refuse. Comms records
are unclassified only — any other label refuses on write and is
excluded on read. Calculators refuse invented defaults (missing
likelihood/impact, readiness inputs, severity, resourcesNeeded)
and label their basis; contracts validate keyword/award type/
limit/page, time out, sanitise poison rows with skippedRows
counted, and keep source/fetch/window/page-sum basis. Stored rows
project through a typed allowlist on every read: malformed legacy
rows (bogus enums, incoherent history/ack/calendar claims,
duplicate unit names, non-Map buckets) are excluded and counted
in invalidRecords, never repaired into invented values; comms
aggregate truncation is labelled. Import re-validates every
record, strips Calendar claims, dedupes by id and recorded
content, rejects incoherent/cyclic/dependent records, reconciles
added/skipped/rejected, refuses over-cap or unknown-section files
whole, and rolls back on failure. Calendar transfer claims
before awaiting (parallel sends share one dispatch), releases on
failure, and only lands its claim on the exact record sent —
editing title/date/unit clears the claim. Reload failure keeps
the last board under a may-be-stale banner with retry; an open
edit guards room switches. Design packet:
`design/component-specs/defense.md`,
`design/concept-boards/defense.svg` (illustrative), tokens
`--cn-defense-c1…c6`; external design tools mirror/backfill,
never gate.

Named contract changes from the archive build: supply-advance no
longer skips steps; mission-task dependencies no longer silently
drop self/unknown ids; comms classification other than
unclassified refuses; calculators refuse defaults/clamps instead
of sanitising into invented numbers; personnel-roster unassigned
means no unit record named (matching the board); numeric-string
coordinates refuse; incidentResponse severity must be a listed
value in its exact case (uppercase "CRITICAL" and unknown values
refuse, no medium-protocol default); mission-plan critical path
is the whole dependency chain, not only the finishing task;
asset readiness outside 0..100 refuses instead of clamping.
Existing tests, including the depth suite, updated to these
contracts.
Residue: full typecheck CI-owed; stack rebase owed at
split/landing; manifest/Home pass and concept binary held for
the split PR; no platoon sub-cards, rank-group authorized table,
14-day strip, days-of-supply, supply classes, deadline counts, or
qualification currency because the substrate does not record
those bases; Messages not wired (comms is a board log); Atlas
link-only beyond the Calendar transfer.

Lens-30 exact-final proof (supersedes archive counts above as current
proof): builder probe 52/52, variant probe 23/23, audit probe
material 58/58 (residue 1/2 is the strict uppercase-severity
refusal named above); hardening pins 9/9 (fail-before 9/9 failing
on the archive domain); server 111/111 across 9 defense/HR-defense
files (27 runner suites) plus depth suite 19/19 (fail-before
14/19 on the pre-cure head, the 5 named-contract expectations);
frontend 32/32 across 14 files, extra component suites 15/15;
ESLint 0 errors, 2 warnings. Live TEST walk 21/21 on own ports,
fresh data, errors=[], contracts sourced live, Calendar transfer
verified and deduped, export content-verified, import deduped,
fresh-load 390 every room overflow 0, screenshots inspected
including concept side-by-side and mobile. Walk-found stale-board
race fixed: success notice now fires after reload so no edit form
opens on stale records. Held for independent re-audit; queue stays
29/50; no self-grade.
