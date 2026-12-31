# Aviation lens dossier — The Kneeboard Chart

Approved look: Kneeboard Chart (approved 2026-12-22).
Not ready until independent audit, split PR, merge, deploy, and an
independent live second walk passes desktop + fresh 390px.

## 1. What it is

A pilot's kneeboard: a sectional-style schematic chart drawn only from saved flight
plans whose endpoint coordinates came from a named source, with flight plans, fleet,
and airport lookup on the left and briefing / weight-and-balance / currency / logbook
totals on the right. It records plans (draft vs saved), aircraft, logbook entries,
currency events, endorsements, ratings, track logs, a traffic watchlist, and filing
rehearsals. Booking, charter, payments, and ATC filing are off — nothing in this lens
books, charges, or files anything. The safety line is always visible: "Planning aid —
check official sources before flight. Not filed with ATC unless filing is confirmed by
the filing service itself; Concord filing records are rehearsals and transmit nothing."

## 2. Rooms

Chart · Briefing · Aircraft · Logbook · Currency · Traffic, once. Chart is the
three-column hero (plans aggregate with search and "+N more" · schematic chart with
lat/lng grid, legend, and the verbatim caption "A route line appears only when a
flight plan is saved" · briefing snapshot, W&B, currency, logbook totals) with the
plan form and selected-plan detail below; sole magenta primary "Save flight plan",
draft saving is neutral. Briefing holds METAR/TAF raw reports, NOTAMs, TFR list,
modelled winds aloft, approach-plate index, and chart editions — each sourced with
timestamps or plainly unavailable. Aircraft holds aircraft records, the W&B check,
simplified C172 performance, and fuel-stop arithmetic. Logbook holds entries, totals,
track logs, endorsements, and ratings. Currency holds the simplified-model status,
event recording, and history. Traffic holds the watchlist, OpenSky feed ingest, and
the filing rehearsal.

## 3. Where the numbers come from

One record basis: this account's aviation domain records via `kneeboard-board` —
plans by draft/saved state, route lines (saved plans with sourced endpoint
coordinates only), aircraft, logbook entries and category totals, currency events,
tracks, watchlist, filing rehearsals, endorsements, ratings. Generic artifact
records are a separate basis and are never summed in; the board states this.
Derived values state their basis: plan distance is direct great-circle between
sourced endpoint coordinates (aviationapi.com FAA NASR, OurAirports CC0 fallback,
source stored on the plan; waypoint legs not included), ETE is still-air at the
stated TAS with no wind correction, reserve/estimated burn compute only from
supplied burn/reserve/ETE, and missing inputs (altitude, TAS, fuel, burn, reserve)
are named on the plan instead of defaulted — the old invented 7,500 ft cruise
altitude is gone. Logbook category totals (PIC/SIC/cross-country/night/instrument/
simulated) overlap total time and are never summed into it. Hobbs rolls forward on
logbook add and back on delete by the same recorded hours. Fuel stops are arithmetic
from the aircraft record's cruise/burn/capacity plus the operator's reserve and
refuse when any input is unrecorded.

## 4. Honesty boundaries

- The hero is a labelled schematic, not an FAA sectional: no terrain, airspace
  rings, TFR hatching, or airport positions are invented. Airspace/TFR shapes are
  not drawn at all; the TFR list is fetched from tfr.faa.gov with fetch time or
  plainly unavailable, and absence of a layer is never presented as empty sky.
  Concept render errors (misplaced Class B, "Palo Alto (Moffett)", scrambled
  airports, 407° heading, leg times not summing, garbled CG axes, invented tails
  and "Synced") are not reproduced.
- A route line exists only for a saved plan with sourced coordinates. Drafts draw
  nothing even when coordinates exist; saved plans without sourced coordinates are
  counted and named, never placed by guess. No own-aircraft position marker exists;
  track points are operator-entered with timestamps, labelled as such.
- Filing: `plan-file` transmits nothing — it validates fields and assigns a local
  reference. The board relabels every filing record "Filing rehearsal record — NOT
  filed with ATC", the UI never shows the raw "filed" status as a filing, pilot name
  stays out of board/export, and filing rehearsals are excluded from export.
- Briefing: METAR/TAF are aviationweather.gov raw reports with report/issue times
  and age words (stale labelled stale); flight category is shown only as reported by
  the source. NOTAMs require an operator-configured FAA key and otherwise read
  plainly unavailable — never "no NOTAMs". Winds aloft are Open-Meteo modelled
  pressure-level values, labelled a model, not the FB product. Plate index and chart
  editions are sourced indexes, not current-chart confirmation. Every external call
  has a client timeout so a hanging upstream becomes plain unavailable.
- Weight & balance: gross = empty + stations, CG = moment ÷ gross, reconciled in
  pins. "Within limits — checked against this aircraft's recorded limits" appears
  only when max gross and the CG envelope are recorded and arithmetic passes;
  missing limits return canCheck=false / withinEnvelope=null with the missing limits
  named (previously missing limits read as a pass). Blank stations count as 0 lb and
  the UI says to check every station. Performance is a simplified C172-only model
  (1,500–2,550 lb) with density-altitude method cited and "Always consult POH";
  headwind 0 is stated as an assumption when none is supplied.
- Currency is a simplified day-count model (flight review 730 d, IPC 183 d, medical
  365/365/730 d by class, passenger 3 recorded landings/90 d from the logbook, IFR
  6 approaches/180 d) with the basis printed in the room: not a legal determination,
  takeoffs/full-stop/holding/tracking not recorded, age/class medical rules not
  modelled. "No record" never reads as current. Certificate numbers are never asked
  for and are stripped from board/export if a legacy record carries one.
- Traffic watchlist entries carry no position until a real source reports one —
  "watchlist entry only, not live tracking", never seen is stated. OpenSky ingest
  creates public feed records with source named; it does not track the watchlist and
  is never for traffic avoidance. Endorsements/ratings are operator records, not
  verified privileges. Aircraft deletion preserves logbook entries, labelled
  "aircraft record removed". Deletes arm/confirm with consequences.

## 5. Ecosystem connections

Calendar is the counted connection: a saved plan with a recorded departure sends a
populated event (route, tail, distance/ETE basis, missing inputs, not-filed warning)
through the existing `calendar.events-create` dispatch, verified in the receiving
surface during the walk, deduped on second send via the plan's stored event id.
Plans without a departure are refused — no departure is invented. Forecast and Atlas
are link-only from the footer and labelled as such; no record transfer is claimed.
Export is a compact domain-records JSON with provenance (certificate numbers and
filing rehearsals excluded); import dedupes by record id and never overwrites.

## 6. Substrate classification

Wired: plan create/list/delete/set-status, aircraft CRUD, logbook CRUD/totals,
currency status/events, track logs, airport lookup, METAR/TAF, briefing sources
(NOTAM/TFR/winds/plates/chart catalog), W&B calculate/validate, perf takeoff/landing,
fuel stops, route lines from stored sourced coordinates, watchlist, OpenSky feed
ingest, filing rehearsal, endorsements/ratings, kneeboard board/export/import/
calendar. Unsurfaced, named in the footer: duty-time, flight-summary, slip-utilization
and currency/maintenance/hobbs/weather benches (artifact-shape calculators whose
record-based equivalents above are the honest basis; maintenance-due is an estimate,
not airworthiness), synthetic-vision EFIS attitude (derived attitude must never read
as a certified instrument), route advisor (prior-logbook suggestions; history lives
in the Logbook room), graphical briefing aggregator (its METAR/TAF sources are wired
directly with raw reports), charter/booking panels (record only). Older panels
(Dashboard, Flights, Pilots, Fleet Ops, Maintenance, Charter, W&B, Weather, EFB) are
unmounted; their domain records are preserved and listed above. No shared
menu/top/Home/manifest/hooks touched; no new font.

## 7. Proof

Pins first: `server/tests/aviation-kneeboard-honesty.test.js` (9) — counts/isolation/
anon, draft and unsourced plans draw no line, altitude not invented, filing relabel +
pilot-name/certificate stripping, currency model derivation, watchlist no-position,
W&B missing-limits/over-gross/arithmetic, Hobbs rollback, export/import dedupe,
Calendar refuse-without-departure + dedupe. Frontend
`tests/aviation-kneeboard.test.tsx` (4) — rooms once, safety/caption, saved-only line,
traffic/currency wording, honest empty. Exact-final populated TEST walk on the VM dev
server : empty honest → aircraft → W&B within/missing
limits → perf/fuel → airport lookup sourced → draft no line → saved plan route line
from OurAirports coordinates → Calendar verified + deduped → briefing/NOTAM/TFR
sourced-or-plain → logbook/totals → endorsement/rating → track points → currency →
watchlist → filing rehearsal → export verified → import deduped → fresh-load 390px
every room overflow 0 → zero page errors. Full relevant server/frontend suites and ESLint counts are in the
lens handoff; full typecheck not claimed.

## 8. Product Standard classification

Standalone pilot planning/record product: a pilot who never heard of Concord can
save plans, see an honest schematic route, brief from sourced raw weather, check W&B
against recorded limits, log flights, and track currency records — with every number
traceable to a record, a named source, or a stated calculation, and every absence
labelled instead of filled. It deliberately does not file flight plans, stream
traffic, draw airspace, or determine legal currency/airworthiness; those boundaries
are printed in the product, not buried. Classification: **deep record/planning
product with sourced external data; not a certified EFB, filing service, or legal
currency authority. Not ready** until push/merge/deploy and an independent live
second walk.

## 9. Refinement inventory and hardening (lens 28)

Inventory: 60 registered actions, 45 wired/surfaced, 15 unsurfaced
named here and in the footer. Surfaced directly or through the
kneeboard board aggregate: plan create/list/delete/set-status,
aircraft add/list/delete, logbook add/list/delete/totals, currency
status/events, track logs list/start/append/end, airport lookup,
METAR/TAF, NOTAM/TFR/winds/plates/chart catalog, W&B validate,
performance takeoff/landing, fuel stops, watchlist
tracked/watch/unwatch, OpenSky feed ingest, filing rehearsal
file/list, endorsements/ratings list/add/delete, dashboard counts
(board equivalent), kneeboard board/export/import/calendar.
Unsurfaced, named: currencyCheck, maintenanceDue, hobbsLog,
dutyTimeCheck, flightSummary, maintenanceAlert, weatherCheck and
slipUtilization benches (artifact-shape calculators; the
record-based rooms above are the honest basis, and maintenance is
never airworthiness), calculate-wb (validate-wb surfaces the same
arithmetic with the limits verdict), briefing-graphical (its
METAR/TAF sources are wired directly as raw reports), route-advisor
(prior-logbook suggestions; history lives in the Logbook room),
route-plot (board route lines are the surfaced equivalent; drafts
refuse), aircraft-update (no edit surface yet; records are
add/delete), plan-filing-update (rehearsal status transitions are
not surfaced as flight progress), efis-snapshot (derived attitude
must never read as a certified instrument).

Hardening in the refinement: strict no-coercion inputs (booleans and
objects never become numbers; invalid enums, statuses, dates and
idents refuse instead of inventing defaults — absent dates never
become today, absent Hobbs/tach/kind/conditions stay not recorded);
category hours bounded by total hours; logbook/track/plan aircraft
references must resolve; future records refuse; W&B inverted
envelope, negative arms and missing station arms refuse, poisoned
fields refuse in words, CG is null with no weight; performance and
fuel ranges bounded, reserve at or over capacity is NOT_COMPUTED
never zero stops; certificate numbers are never stored or
returned, and the filing-rehearsal pilot name is checked for
completeness then discarded — never stored or returned in any
shape; W&B loading over 50 stations refuses by name in both
calculate and validate, never sliced into a verdict, and a
present-but-non-list load (or malformed aircraft/envelope/figure)
refuses by name instead of being ignored into a within-limits
verdict; METAR
flight category carries provenance (source-reported vs derived
by Concord from reported visibility/ceiling) and stations past
the 10-per-request cap are named truncated/missing, never
silently dropped (briefing stations and capped briefing lists
named the same way, route-plot waypoints refuse past 50 instead
of slicing); plan departure is type-strict (numeric/boolean
refuse, impossible calendar dates refuse) and the filing
rehearsal departure is equally strict — a real ISO date/time or
real HHMM Zulu, so 2030-02-30 and 2460Z/2360Z refuse instead of
rolling into a filed record; aircraft-update
validates the whole next record before applying, so a refused
update mutates nothing; import is a
per-bucket allowlist projection (invalid records skipped and
counted, duplicate ids or over 10,000 records refuse whole,
exact-record multiset dedupe over a canon that sorts keys at
every depth so nested points/approaches count, plan/logbook/
track aircraft references resolve only to aircraft actually
present after import, garbage departure counts invalid,
existing records never overwritten; projections never silently
truncate or alter a record — track points past 10,000, logbook
approaches past 50, garbage/non-list routes and approaches,
invalid aircraft kind or out-of-range year (the same validation
as aircraft-add), invalid nested points and over-cap text all
count invalid instead of being sliced, filtered, nulled or
replaced)
that strips unearned provenance — sourced coordinates, watchlist
positions, Calendar linkage and Hobbs application never import, so
a forged file cannot draw a route line or claim a position;
distance/ETE and track distance/maxima are recomputed in the board
projection, never trusted from storage; Calendar sends claim
before awaiting (concurrent sends share one event), draft and
past-departure plans refuse, and deleting or drafting a plan
cancels an in-flight send and removes a sent event or names its id;
external-source absence is named per source (briefing, winds,
chart editions, TFR shown-vs-total, missing METAR/TAF stations) and
never reads as empty sky; a recorded zero computes as zero
(perf OAT/pressure altitude, ceiling, fuel/reserve, track
altitude/ground speed — never an assumed standard value);
artifact macros never pass over poisoned input (maintenance
meters refuse or read unknown, duty periods end-before-start /
no-start / span-contradicting are excluded and named, garbage AD
entries refuse, Hobbs/flight-summary poisoned flights are
excluded and named, boolean ceiling/visibility is unknown);
plan-create garbage tas/burn/reserve/fuel refuse like garbage
altitude; airport frequencies/runways/fuel non-list or malformed
payloads are named unavailable; aircraft-update enforces the
same per-field caps as aircraft-add and the board projection
(one caps table, unsupported fields refuse) so a record cannot
be updated off its own board; currency-status counts only the
real medical classes and allowed event kinds; malformed METAR
clouds refuse cleanly by name, a zero-weight W&B station with a
garbage arm refuses, and import names unknown sections instead
of calling them deduped; plan and filing surfaces name fuel
truth — stated fuel below estimated burn plus reserve is named
insufficient and fuel past the aircraft's recorded capacity is
named on create/list/board/status/filing, never a clean rehearsal
for a flight that cannot be flown on the fuel stated; airport
frequency values must sit in a real aviation band and impossible
coordinates/elevation/name/city are named unavailable parts (the
OurAirports fallback names its missing frequencies/runways/fuel
the same way); weatherCheck names every present-but-invalid
wind/temperature/dewpoint/altimeter input in invalidInputs;
aircraft-delete refuses while plans/logbook/tracks still
reference it (counts named), filing and Calendar refuse a ghost
aircraft reference, and export excludes ghost-referencing
records with counts named so the exported set reimports clean;
approach-plates malformed payloads refuse as malformed, never
as no published procedures (only a genuine empty list is
absence); route-advisor refuses a garbage/non-list/duplicate
waypoint and includes supplied waypoints in its suggestion;
METAR field garbage (visib/temp/wind/altimeter) reads null and
is named in invalidFields, briefing lists are validated and
projected with malformed parts refusing by name, and a track
leg over 50 nm at over 2000 kt implied is refused as a
teleport (import projection invalidates the same legs);
route distance/ETE/estimated burn sum the great-circle legs over
departure, every waypoint, and destination from sourced
coordinates (an unresolved waypoint names the route fuel
unchecked, never clean direct math; the chart draws the filed
route whole or no line), stated fuel with no recorded aircraft
capacity (or no aircraft) names capacity unchecked on plan and
filing surfaces, and filing names alternate fuel as not included
in the estimate; chained track hops accumulating over 50 nm at
over 2000 kt implied over any window refuse on append and count
invalid on import (EFIS and track-end refuse the same poisoned
track whole); METAR/TAF/weatherCheck timestamps must be real
instants (garbage/future report and issue times, impossible TAF
validity windows read null and are named), and impossible METAR
relations (dewpoint above temperature, gust below sustained
speed or in calm air, 000 direction with wind) are named in
invalidFields on METAR and briefing surfaces; airport frequency
use must be a known use and the value must sit in the band for
that use (empty/unknown use, tower or approach/departure on the
nav band, tower at 400 MHz, or a guard frequency 121.5/243.0
sourced as a use name frequencies unavailable; approach/
departure are comm-band 118-136.975 with UHF pairing, values
must sit on a channel in their band (25 kHz comm/UHF grid,
50 kHz nav grid; HF assigned frequencies exempt) and string
forms normalize to the channel text; track points must sit
inside the started/ended window when a bound is present and
no started/ended/point time may be in the future (import,
board, list, dashboard, export, EFIS, append and end share
the one projection; the <=50 nm short-leg allowance is the
named floor residual); a date/time with a clock but no
timezone refuses or is named everywhere, never read in
server-local time;
CTAF/UNICOM/clearance/center/FSS/nav/HF uses are surfaced, duplicate frequencies for
one use are joined); plan-delete names filing rehearsals
retained as history and filings read plan record deleted;
route-advisor names idents not in the pilot's records as
unverified (it has no airport-database check); approach-plates
maps pdf_name to the plate file name, never the chart cycle
(cycle comes only from a source cycle field);
anonymous watch/track/calendar/feed
writes refuse at the domain. Design packet in Git
(`design/component-specs/aviation.md`,
`design/concept-boards/aviation.svg`, `--cn-aviation-c1…c6`);
external design tools mirror/backfill, never gate.
