# Public Safety lens dossier — The Dispatch Board

Approved look: Dispatch Board (concept-dispatchboard.webp). Local held build 2026-12-24, refined lens 29 2026-12-30 (see §9); Not ready until push
choice after Home/stack clears, merge/deploy, and an independent live
second walk passes desktop + fresh 390px.

## 1. What it is

A calm light CAD-style coordination board for a person or agency crew tracking
incidents and units as records: triage queue aggregate left, schematic
recorded-position map centre, units/readiness aggregate right, sole
dispatch-blue "Dispatch nearest unit" primary. It records incidents, units,
confirmed status transitions, agency scopes with roles, mutual-aid
share/commit records, timeline events, and USGS earthquake data. It is not an
official emergency service, CAD system, or 911 console, and that boundary
stands above every room: "Planning and coordination board — not an official
emergency service. In an emergency call 911. Dispatching here records an
assignment in Concord; it sends no page, radio call, or 911-console message."
No prices, payments, official seals/badges, or "all systems normal" anywhere.

## 2. Rooms

Board · Incidents · Units · Triage · Timeline · Readiness · Quakes, once, plus
a board-scope selector (personal board or one agency the user belongs to).
Board is the three-column hero: triage queue with search and "+N more —
search to narrow" · schematic lat/lng map with legend and the verbatim caption
"A unit moves only when its status is confirmed — nothing moves on a guess" ·
units grouped EMS/Fire/Patrol/Support, readiness in words with its rule, and
the confirm-before-dispatch flow; selected-incident detail and recent timeline
below. Incidents records incidents (coordinates optional) and manual dispatch.
Units holds the roster, legal lifecycle transitions only, position recording,
record edit, and clear-position. Triage prints the full queue with the score
formula and a training-only patient calculator. Timeline shows the selected
incident's full confirmed event log plus the board event log. Readiness holds
the roster rollup, alerts, agencies (create/join/browse/members/roles/
visibility/consent/leave/delete), and mutual aid (share/list/commit/recall).
Quakes reads the USGS feed live with source/fetch times and can ingest a USGS
sample as public feed records.

## 3. Where the numbers come from

One record basis per scope: incident/unit/event records in the selected scope
(personal, or one agency verified by membership) via `dispatch-board`. Open
incidents split High (P1–P2) + Medium (P3) + Low (P4–P5) and sum to the open
total; unit status and kind counts each sum to the roster total;
positioned/unpositioned counts are printed for incidents and units. Triage
order is the board dispatch score (6 − priority) × 20 + waiting minutes capped
at 40 + 25 if unassigned, derived from created-at; board-rule breach = P1/P2
unassigned over 5 minutes. Readiness % = available units ÷ roster total
(Ready ≥60%, Stretched 30–59%, Stretched thin >0–29%, none available, no
roster = cannot be derived, never an invented percentage); kind gaps are
demand-based (a live incident wants that kind and none is available).
Nearest-unit is kind-fit first (medical→ambulance, fire→engine/ladder,
police/traffic→patrol, rescue→rescue, hazmat→hazmat), then straight-line
haversine distance from recorded coordinates, shown in km with miles
conversion; ETA is an estimate at an assumed 50 km/h, minimum 1 minute.
Positions are operator-entered records — a marker moves only when a position
record is updated. A null-coordinate bug (Number(null) === 0 pinning
position-less incidents at 0,0) is fixed and pinned.

## 4. Honesty boundaries

- Dispatch, mutual-aid commit, and status changes are Concord records. No SMS
  page, radio call, or 911-console message is sent or claimed; confirm panels
  and notices say to confirm with crews through real channels. A recommended
  route is dashed and labelled estimate; assignment exists only after Confirm
  dispatch, and status words change only through the server lifecycle
  (illegal jumps refused, legal next set rendered from the server).
- No position, no pin and no nearest ranking: unpositioned incidents/units are
  listed and counted, wanted-kind unpositioned units are named, and manual
  dispatch records distance as unknown. No live GPS/AVL, street tiles, road
  routing, or arrival promise is claimed; the map is a labelled schematic.
- Triage score and board-rule breaches are this board's sorting rules, not
  clinical or official standards, and are named as such. The patient triage
  calculator is training/planning only, requires all four inputs explicitly
  (its silent severity-3/pulse-80 defaults are never used), labels response
  time a category, and directs real patients to dispatcher/local protocol.
- Readiness is roster availability only — crew, equipment, fuel, and station
  state are not recorded, so no all-clear is ever derived. An empty queue or
  quiet quake feed is a statement about these records/feed window only.
- Agencies: membership and role gates are server-enforced (chief/supervisor/
  responder write, trainee read-only); private agencies refuse join-by-id;
  mutual aid requires target consent, a real incident in the source agency,
  and a real available unit in the target roster; recall does not auto-stand
  down committed units and the UI says so. Member names are not part of the
  roster record (shortened ids + role words); a second chief cannot be minted
  by role change.
- Earthquakes are USGS Earthquake Hazards Program 2.5+ past-day data with
  magnitude/place/time/age/depth/tsunami flag/event link, fetched live or
  plainly unavailable with sanitised errors; ingest creates public feed
  records with source named. Quakes are not pinned on the board map and imply
  no local risk judgement.
- Deletes arm/confirm with consequences; the server refuses deleting an
  incident with an active unit or a unit committed to an incident, and those
  refusals surface in plain words. Concept render inventions (Atlas masthead,
  Jordan M. dispatcher, incident/unit ids, street names, solid pending route,
  non-summing sub-counts, invented timeline stages, Board v2.4) are not
  reproduced.

## 5. Ecosystem connections

Calendar is the counted connection: an incident follow-up at a time the
operator chooses sends a populated event (kind, priority, status words,
recorded location, assigned unit record, provenance, and the 911 boundary)
through the existing `calendar.events-create` dispatch, verified in the
receiving surface during the walk and deduped on same-time resend; no time is
invented. Atlas sites and Calendar shifts are link-only beyond that transfer
and labelled as such; Messages to units is named not wired — no message is
claimed sent. Agency mutual aid is a real in-Concord share/commit record
between consenting agencies, walked end to end. Export is a scoped
incident/unit/event JSON with provenance (operator-entered positions, not an
official incident report); import dedupes by record id and never overwrites.

## 6. Substrate classification

Wired: incident create-geo/list/status/delete, incident timeline, triage
queue, active alerts (board aggregate), unit add/list/update/delete/position,
nearest-unit, dispatch-unit, unit-status-advance, readiness rollup (board
aggregate), agency create/join/leave/delete/members/set-role/mine/list/
set-visibility/mutual-aid-consent, mutual-aid share/list/commit-unit/recall,
USGS feed ingest, triageAssess (training-only), plus new dispatch-board /
dispatch-export / dispatch-import / dispatch-calendar-incident / quakes-list.
Unsurfaced, named in the footer: dispatchOptimize and incidentLog artifact
benches (superseded by the record-derived queue; they default distances and
response minutes and can assign one unit to every incident) and
resourceReadiness bench (manual numbers superseded by roster-derived
readiness; defaults supplies to 100%). Map-state/EMS-dashboard aggregates are
superseded by dispatch-board on the same records. Older panels (CAD console,
EMS overview, workspace, agency mutual-aid panel, quake feed panel) are
unmounted; their incident/unit/agency records are preserved. No shared
menu/top/Home/manifest/hooks touched; no new font; record only.

## 7. Proof

Pins first: `server/tests/emergency-dispatchboard-honesty.test.js` (8) —
counts reconcile/isolation/anon/readiness, null coords never pin or rank,
kind-fit before distance + ETA formula, lifecycle illegal/double-dispatch
refusals, stand-down reopens, full run resolves with timeline events, triage
order/score/rule wording, export/import dedupe + provenance, Calendar
refuse/dedupe with 911 text, quakes mocked shape + plain failure. Frontend
`tests/emergency-dispatchboard.test.tsx` (4) — rooms once, 911 boundary,
caption, band equation, unpositioned honesty, recommendation-not-dispatched,
sole blue primary, readiness rule, honest empty, triage defaults refused,
quakes not loaded until fetched. Exact-final populated TEST walk on the VM
dev server, 25/25, errors=[]: empty honest → roster (2 positioned, 1 not) →
incidents P1 positioned/P3/P5 unpositioned → queue order/bands/map counts →
nearest recommendation dashed, not dispatched → confirm dispatch → en route /
on scene / clear resolves → timeline real events → unpositioned nearest
refused + manual dispatch distance unknown → delete refusals → stand-down
reopens → unit edit + clear position → Calendar verified + deduped → triage
formula + training calculator → readiness rule → export verified → import
deduped → agencies A/B created, browse/members, throwaway agency deleted →
agency scope isolation + consent → mutual-aid share → commit → recall does
not auto-stand-down → operator stand-down → USGS quakes sourced (20 of 44) +
ingest → fresh-load 390px every room overflow 0 → zero page errors.
Screenshots and concept side-by-side in
the builder evidence folder (screenshots, concept critique, walk/test logs).
Relevant suites: server 107/107 (9 suites), frontend 17/17 (6 suites),
ESLint 0 errors / 3 warnings; full typecheck not claimed.

## 8. Product Standard classification

Standalone coordination product: a volunteer crew or small agency that never
heard of Concord can record incidents and units, see an honest triage order
and schematic board, get a kind-fit nearest recommendation with its estimate
basis, confirm dispatch and status changes as records, share incidents with
consenting agencies, and read sourced earthquake data — with every count
reconciling on a stated basis and every absence labelled instead of filled.
It deliberately does not page crews, route on roads, track live positions,
direct patient care, or act as an official emergency service; those
boundaries are printed in the product, not buried. Classification: **deep
record/coordination product with sourced external data; not a CAD/911
system, paging service, or clinical authority. Not ready** until
push/merge/deploy and an independent live second walk.

## 9. Refinement inventory and hardening (lens 29, 2026-12-30)

Inventory: 43 registered actions. Wired/surfaced (32): triageAssess
(training-only), incident-status, incident-delete, unit-add,
unit-update, unit-delete, incident-create-geo, unit-position,
nearest-unit, dispatch-unit, unit-status-advance, incident-timeline,
agency-create, agency-join, agency-leave, agency-delete,
agency-members, agency-set-role, agency-mine, agency-list,
agency-set-visibility, agency-mutual-aid-consent, mutual-aid-share,
mutual-aid-list, mutual-aid-commit-unit, mutual-aid-recall, feed,
dispatch-board, dispatch-export, dispatch-import,
dispatch-calendar-incident, quakes-list. Unsurfaced, named (11):
dispatchOptimize, incidentLog, resourceReadiness (artifact benches —
board queue/readiness derive from live records instead),
incident-create (superseded by incident-create-geo, same validation),
incident-list, unit-list, ems-dashboard, map-state, triage-queue,
readiness-rollup, active-alerts (aggregates superseded by
dispatch-board on the same records). Every unsurfaced action is
hardened to the same strictness; none is a dead button.

Hardening contract changes (named): present-but-invalid input refuses
by name everywhere — no coercion, clamping, silent truncation or
invented defaults (incident kind/priority/coords, unit kind/status/
name/station, calculator vitals/counts, agency visibility/roles,
mutual-aid consent boolean, feed/quakes limits). A new unit starts
available or out_of_service only; dispatched is reached only through
a dispatch assignment, never a bare status jump (available →
dispatched removed from the lifecycle). Manual incident-status only
closes (resolved/cancelled) with no active unit; dispatched/on_scene/
open derive from unit records and assignment cannot be typed in;
closed incidents cannot dispatch, reopen, be shared, or receive a
mutual-aid commit. Multi-unit dispatch is recorded honestly: the
first unit clearing does not resolve an incident while another unit
remains committed, and the assignee pointer follows the remaining
unit; kind-mismatch manual dispatch is named as the operator's call.
Calculators: triageAssess requires all four inputs; dispatchOptimize
assigns each available unit at most once with recorded distances;
incidentLog refuses future timestamps and averages recorded
responses only (null when none recorded); resourceReadiness refuses
ready>total and missing supplies. Stored records failing validation
(legacy/hand-poisoned) are excluded from every projection and counted
as invalidRecords on the board; a forged/stale assignedUnitId pointer
never reads as coverage (effective assignment derives from actively
committed units). Import re-validates every record, requires
cross-references to resolve and assignment to be reciprocal, counts
invalid separately from deduped, caps lists at 2000, and strips
calendar/mutual-aid provenance; export carries valid records only.
Calendar follow-up requires a real future ISO date-time with timezone
and claims before awaiting, so concurrent same-time sends create one
event. USGS rows are field-sanitised (magnitude/place/time/coords/
depth ranges, USGS-only event URLs, invalid rows counted); feed
ingest skips and counts rows it cannot state honestly instead of
ingesting "Mnull". Design packet in Git
(`design/component-specs/public-safety.md`,
`design/concept-boards/public-safety.svg`,
`--cn-public-safety-c1…c6`); external design tools mirror/backfill,
never gate. No shared menu/top bar/Home/manifest files; record only.
Cure1 (audit pass1): one coherent scope projection drives every
surface — effective assignment (own + mutual-aid coverage) in board,
triage-queue, active-alerts, incident-list and map-state, so a forged
pointer never reads as coverage anywhere; stored-record coherence
(closedAt agreement, dispatched/on-scene only with a committed unit,
active unit only to a live incident, non-active unit pointing nowhere,
mutual unit only under a reciprocating active share, events only for
live incidents at/after creation with real mutual-aid provenance) is
excluded and counted as invalidRecords. Import reciprocity runs both
directions with status coherence; mutual-aid/pre-creation/post-close
events refuse. Export carries effective coherent records only
(forged pointer unassigned, mutual coverage/commitment and mutual
events not carried), so an own export reimports clean, including
multi-unit and mutual-aid scopes; deleting an incident purges its
timeline. Mutual aid is visible at the source (coverage, breach and
close guard include mutual units, kind mismatch named as manual
dispatch, recall refused while a unit is committed, agency-delete
refused with an active share or committed unit, stand-down returns
the source incident to open). USGS tsunami garbage reads unknown
(null), feed ingests only a past-week-to-now window, claims before
awaiting so concurrent calls ingest once, and anonymous feed ingest
refuses. Impossible dates refuse in every timezone form (Feb 30 with
an offset included); a throwing Calendar create is contained as a
plain refusal. Readiness bands derive from the unrounded ratio
(displayed % rounded). The only chief cannot be demoted. Residue:
unit kind cannot change mid-assignment; dispatchOptimize ETA floors
at 1 minute and duplicate unit names refuse; triageAssess severity is
1 most severe to 5 least, levels 1-4 only, expectant categorisation
not assigned from four inputs. Queue stays 28/50 until independent
re-audit passes this lens.
Cure2 (audit pass2): record identity is unique in the coherent
projection — one record per id per scope for incidents, units,
events and mutual-aid shares, keep-first exactly as import dedupes,
later duplicates excluded and counted as invalidRecords, so one
unit id can never cover two incidents or double-count the roster
(the uncovered incident boards open/unassigned when its pointer
resolves to the surviving unit record; a ghost pointer still
excludes). Whitespace-padded record ids/references are incoherent,
never trimmed into a match. Post-close events (beyond the same 5s
closing-event allowance import uses) are excluded and counted in
the projection, so board, timeline and export agree with import
and an own export reimports clean. dispatchOptimize serves
incidents in priority order (P1 first, ties in listed order), each
taking the nearest remaining available unit, basis reworded to
match; assignments report in listed order. quakes-list enforces
the past-day window it prints (event time within the past day,
5-minute future clock allowance) and trimmed-id uniqueness —
stale/future/timeless/duplicate rows are excluded and counted as
invalidRows; feed quake identity is the trimmed source id, so a
whitespace variant ingests once. Residue adjudications: a stored
"clear" unit status (transient word no action stores) is
incoherent, excluded/counted and refused on import; Calendar
follow-up must be strictly future (no past grace); consent revoke
blocks new shares and new mutual commits while already-committed
coverage stands until stand-down/recall; agency-delete is refused
while an own unit is actively dispatched. Kept as named contracts:
imported dispatched/unit_status events on an open unassigned
incident are stood-down history an own export legitimately
carries; duplicate-id import keeps the first record and skips the
rest as deduped; triage severity 1 with normal vitals reads level
2 (vitals drive the category, reported severity caps it);
resourceReadiness bands derive from the unrounded value as its
basis prints; a mutual unit clearing returns the source incident
to open (the source agency owns resolution; only an own-unit
clear resolves). Queue stays 28/50 until independent re-audit
passes this lens.
Cure3 (audit pass3): identity operations act on the identity, not
the first raw record — deleting an incident/unit id removes every
record carrying it (recordsRemoved stated; a coherently assigned
unit or covered incident still refuses with duplicates intact),
incident pointers naming a deleted unit follow remaining coverage
or return open/unassigned, and event uniqueness runs after timing/
provenance coherence like incidents/units, so a valid duplicate
event boards beside its incoherent twin. USGS quakes-list and feed
scan and sanitise the whole feed before applying the limit —
invalid head rows never hide valid rows; counts state scannedRows,
validRows and (feed) notIngested beyond the limit, and feed claims
only rows it attempts. Duplicate share records resolve to one
canonical record on every surface (projection, list, commit,
recall, close guard, agency-delete): the record reality
reciprocates (a real active target unit named in its commitments
pointing back) outranks duplicates, then active outranks recalled;
recall settles every record carrying the id, and a stand-down exit
always resolves to the actively committed record carrying a unit
id, so no duplicate ordering deadlocks close/stand-down/recall/
agency-delete. Mutual-aid identity is source-scoped: provenance
events land on the source incident's timeline only, the
incident-delete share guard matches only shares this agency
sourced, and the share duplicate check is (source, target,
incident) — a same-id incident in another scope (reachable by
legitimate import) is a different record for timeline, close,
delete and share rights. Residue cured: dispatchOptimize honours
recorded kind fields (kind-matching unit preferred, mismatch named
kindMatch false, unrecorded kind null, unknown kind refuses),
trims names/descriptions and indexes duplicate descriptions
(incidentIndex); import claims an identity only after coherence
(first coherent duplicate imports, incoherent twins counted
invalid, later duplicates skipped) and dedupes against coherent
existing records only, so a valid record colliding with an invalid
poison id imports and boards while the poison stays excluded and
counted — this supersedes the cure2 kept contract that duplicate-id
import keeps the first record. Kept as named contracts: the other
cure2 contracts above stand. Queue stays 28/50 until independent
re-audit passes this lens.
Cure4 (audit pass4): incident/unit identity is claimed by the first
coherent record, uniqueness after coherence for every record type —
an incoherent-first duplicate (dispatched incident with a ghost
pointer; unit dispatched to a missing/closed incident or non-active
still pointing) is excluded and counted and never loses its valid
twin, while a first coherent record still claims the identity so a
later clone never covers or double-counts; incident/unit selection
iterates coverage coherence to a fixed point, mutual coverage reads
the target roster's first-coherent unit record, and a dispatched
incident whose covering unit is identity-blocked or stood down
boards open/unassigned instead of vanishing. Import against a
coherence-excluded poison id boards exactly what it reports added
(this makes the cure3 import claim true for coherence-excluded
poison, not only basic-invalid poison, and supersedes the cure3
wording that event uniqueness ran "like incidents/units" — it now
does). Canonical share scoring counts reciprocated commitments
only: unreciprocated committedUnits length (ghost ids, or real
units not pointing back) scores nothing and never breaks the
reciprocated > active > recalled ordering, ties keep first.
Incident-delete pointer clearing is scoped to own non-mutual
units: deleting a same-id incident in the target scope (reachable
by legitimate import) cannot null a mutual unit's
assignedIncidentId or silently cut source/third-agency coverage;
own stale pointers still clear. Residue cured: a quakes-list row
with garbage magnitude/place does not claim its trimmed id against
a later more fully stated twin (the most fully stated row lists,
duplicates counted invalid; a garbage-field row with no stated
twin still lists with null fields). Queue stays 28/50 until
independent re-audit passes this lens.

Cure5 (audit pass5): canonical share scoring reads only the target
roster's first-coherent unit record per identity — an
identity-blocked shadow clone pointing back scores nothing, one
unit identity scores at most once, and a reciprocation claim
carried only by a shadow clone counts against the record, so no
shadow duplicate outranks or ties the real target in
active/active, active/recalled or reciprocated orderings (ghost
committedUnits length alone still scores nothing, ties keep
first). Incident identity is claimed only through
coherent records: pointer and potential coverage come only from
units that board, stand down on the roster, or are identity-blocked
by a coherent twin (mutual pointer/potential only when the
committed id boards on the target roster); a dispatched incident
pointing only at an incoherent-only unit, or carrying a ghost
pointer beside real coverage, loses to its valid twin. Import
judges reciprocity with coherence-excluded existing partners in
the pool and lands imported records ahead of same-id poison, so
import against a coherence-excluded poison pair boards the
imported record it reports added. Residue cured: quakes-list
complementary partial rows for one event id (mag-only / place-only)
merge their stated fields, duplicates counted invalid; feed still
ingests only fully stated rows. Queue stays 28/50 until
independent re-audit passes this lens.

Cure6 (audit pass6): canonical share scoring credits a
reciprocated commitment carried by the target roster's
first-coherent unit record independent of the share record's own
active/recalled status (roster coherence for scoring and mutual
pointer resolution no longer requires an active share; boarding
and coverage stay canonical-active-only). Ordering contract:
reciprocated count first, so a reciprocated recalled record
outranks an unreciprocated active duplicate — shadow- or
ghost-carried — in every ordering and cannot be resurrected under
another agency; then active over recalled within the same
reciprocation class (active reciprocated outranks recalled, the
cure3 deadlock ordering; active-empty outranks recalled-empty,
the cure3 commit path); then the shadow-claim penalty as a capped
tiebreak inside a class, capped below the active/recalled gap so
planted poison clones (101+) never flip canonical resolution
across reciprocation or status classes. The source incident
pointing at a recalled share's committed unit boards
open/unassigned instead of vanishing, and commit/recall against
the recalled canonical record refuse as recalled. Residue cured:
the unbounded shadow penalty. Queue stays 28/50 until independent
re-audit passes this lens.

Cure7 (audit pass7): settlement at every exit that removes the
reciprocation evidence holding a recalled share canonical.
Stand-down of the committed unit under a recalled canonical
record, recall against a recalled canonical record (refusal
unchanged, duplicates settled first), unit-delete of the stranded
unit, and source incident close/delete each settle every record
carrying the share id to recalled, the way recall already did, so
an active shadow/ghost duplicate can never become canonical when
the unit stands down in any ordering — it never lists under the
duplicate agency and its commit refuses as recalled. Recalled/
recalled score ties resolve to the earliest recalledAt, so a
duplicate settled at the exit never takes the listing from the
record recalled first. Canonical-active exits never settle:
active-empty still outranks recalled-empty and the cure3
recommit/recall path stays intact. Queue stays 28/50 until
independent re-audit passes this lens.

Cure8 (audit pass8): settlement at import, the last
evidence-removal route. Importing a twin of the stranded
reciprocated unit into its own agency (an available twin from an
older export, or a dispatched incident+unit pair) lands ahead of
the coherence-excluded stranded record and claims the unit
identity, removing the reciprocation evidence exactly as
stand-down does; when a landing imported unit displaces the
roster record reciprocating a recalled canonical share, every
record carrying that share id settles to recalled before the twin
lands, so an active shadow/ghost duplicate never lists under the
duplicate agency and its commit refuses as recalled, in any
ordering. Judged on the pre-import roster and only for units
that actually land: a refused twin, a twin imported into a
different agency, and an unrelated import settle nothing;
canonical-active imports never settle (active-empty still
outranks recalled-empty, the cure3 recommit path stays intact)
and poison reciprocating no recalled canonical share imports
exactly as before (cure5 poison-import contract intact).
Between two non-reciprocated recalled records the earliest
recalledAt decides before the shadow-claim penalty, so the
stranded record left identity-blocked behind an imported twin
cannot hand the recalled listing to a settled ghost duplicate;
equal stamps still fall to score. Queue stays 28/50 until
independent re-audit passes this lens.
