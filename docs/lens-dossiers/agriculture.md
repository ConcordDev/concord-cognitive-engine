# Agriculture lens dossier — Field Rows

Approved look: Field Rows (approved 2026-12-22, concept-fieldrows.webp).
Not ready until independent audit, split PR, merge, deploy, and an
independent live second walk pass desktop + fresh 390px.

## 1. What it is

A farm record desk drawn as an aerial schematic: fields with crop-row stripes, the
selected field outlined in tractor orange, and a dashed pass line only where a planting
or harvest pass is actually logged. It records fields, zones, scouting, prescriptions,
nitrogen, passes, equipment, work orders, grain bins, costs, trials, soil grids and
imagery links, plus generic crop/livestock/water/harvest-lot/certification records.
Buying, selling and payouts are not open; cost entries are records and scenarios only.

## 2. Rooms

Fields · Crops · Livestock · Equipment · Water · Harvest · Certifications · Map, once.
Fields is the three-column hero (aggregate/needs/groups · schematic · selected field with
sole orange "Log a pass", weather & spray, prescription, yield estimate + trial compare)
with a field desk below (field records, zones/scouting/work orders, soil/greenness/imagery,
costs & scenario). Crops holds crop-cycle records, planting passes, rotation/season/pest
benches and seed-trial entries. Equipment holds machines, recorded telemetry updates/imports
and tank mixes. Harvest holds harvest passes, grain bins and yield maps from supplied
monitor points. Map is the schematic with layer toggles, coordinates on file, and World
Bank reference yields.

## 3. Where the numbers come from

Two record bases, never summed: (a) domain records via `fieldrows-board` — fields/acres,
zones, scouting pins, equipment, prescriptions by state, passes, work orders, bins,
costs, trials — counts are sums of the listed records; (b) generic artifact records
(Crop/Animal/WaterSystem/Harvest/Certification plus legacy Field/FarmEquipment) loaded
per room and labelled separate, because both bases can describe the same ground.
Derived values state their basis: yield estimate = crop band × soil adjustment blended
with recorded harvest history on that field; profit scenario = recorded bushels × a
price the operator types minus recorded costs; trial ranking = recorded yields per
replicate; bin inventory = recorded loads minus unloads with capacity/inventory refusals;
zone coverage compares summed zone acres to recorded field acres. Blank numbers stay
absent; nothing stores an invented 0, 100% fuel, or default temperature.

## 4. Honesty boundaries

- The hero is a schematic from field records, not satellite imagery or a surveyed
  boundary; rectangle size follows recorded acreage, placement is not geographic.
- `satellite-ndvi-fetch` is a weather-driver greenness proxy (Open-Meteo archive soil
  moisture/temperature/radiation). The board relabels it modelled, not satellite NDVI,
  with formula basis; it is not a yield or health diagnosis.
- Weather/spray: Open-Meteo forecast for the field's recorded coordinates, source and
  load time shown, °C/mm converted to °F/in with conversion stated. Soil moisture is a
  modelled 0–1 cm forecast value, not a sensor. Spray scoring states thresholds and that
  the product label and local rules govern; no "safe to spray" claim.
- Prescription draft ≠ approved ≠ applied: draft copy says no rate applied until
  approved; approval records a decision; nitrogen applications are separate records.
  No rate is recommended. Tank-mix compatibility is never inferred from component count.
- Equipment fuel/DEF/speed/position are unknown until a recorded update or import;
  updates are labelled manual/imported records, never live telemetry. Import sync list is
  provenance, not a live connection.
- Pest bench returns possible keyword matches, explicitly not a diagnosis, and does not
  surface chemical treatment instructions; extension/agronomist confirmation is directed.
- Soil grid generation is a sampling plan with no soil values; lab imports are records
  with import date; range comparison is general information, not a field prescription.
- Certification records are the operator's records; status is never verified with a
  certifying body. Harvest ticket codes are system record ids, not scale tickets.
  Livestock vet/feed entries are records, not veterinary advice. Water running state is
  never claimed. World Bank yields are external reference with source/year, never the
  farm's yield. External failures render plain unavailable, never stale or invented data.

## 5. Connections

Counted: Calendar — a scheduled work order sends one event carrying operation + field,
verified in Calendar search, second send deduped server-side (`calendarEventId` on the
work order); unscheduled work orders are refused. Link-only labelled, not counted:
Forecast, Atlas, Accounting, Files — no populated deduped handoff exists yet.
Export is a JSON download of domain records with scope/provenance inside the file;
import dedupes on natural keys, remaps field ids, skips orphaned children, and importing
the same file twice adds nothing. Generic records are outside export scope and say so.

## 6. Registered but not shown

- `rotationPlan` — needs operator-supplied rotation rules; the surfaced plan-crop table
  covers next-crop ranking with its basis stated.
- `yieldAnalysis` — history average is already shown from recorded passes in the yield
  estimate blend.
- `equipmentDue` — needs service-interval/last-service fields the domain equipment shape
  does not carry; legacy equipment records show next-service dates where recorded.
- `analyze` — dispatcher stub pointing at the real benches, which are surfaced directly.
- Old Farm Desk panels (Ops, Ops Center/Deere, FieldView, Plans, Scout, workbench
  overlay) unmounted; their records are preserved and surfaced in Field Rows rooms.
- Manifest/Home/menu naming and concept binary held (app-own files only); no new font.

## 7. Not verified here

Live deployment, independent second walk, real satellite imagery (none exists in the
substrate), real machine telemetry feeds, certifying-body status, and upstream
Open-Meteo/World Bank values beyond sourced-or-plain rendering. Full-repo typecheck not
claimed. Geographic map placement awaits a maps decision; unifying domain and generic
record stores awaits a migration decision.

## 8. Product Standard classification

Standalone-usable farm record product: a new operator can record fields and passes,
see honest counts and a schematic that only claims what records support, draft/approve
prescriptions without confusing approval with application, check sourced weather/spray
basis, and export/import their domain records — without Concord knowledge and without
any fabricated telemetry, imagery, yield, certification, or sale. Classification:
**record-true, estimate-labelled**; ready only after the
held shared items are decided and the live second walk passes.

## 9. Refinement pass (lens 27, queue 26/50 at start)

Inventory: 75 registered agriculture actions; 68 wired/surfaced
(50 called directly by Field Rows, 18 list actions whose records the
`fieldrows-board` aggregate surfaces), 7 unsurfaced named:
`rotationPlan`, `yieldAnalysis`, `equipmentDue`, `analyze` (above),
`field-delete` (legacy duplicate of `fieldrows-delete-field`, now
cascading the same way), `prescriptions-delete` (no delete control
in the room yet), `dashboard-summary` (board counts cover it; its
yield basis corrected below).

Hardening + named contract changes in this pass:

- Strict no-coercion validation across field/equipment/zone/
  prescription/pass/nitrogen/imagery/tank-mix/work-order/bin/cost/
  trial/soil/telemetry writes: booleans, objects, garbage strings,
  Infinity and out-of-range values refuse in plain words and change
  nothing; `field-update` and telemetry/soil-import refusals are
  atomic (validate whole, then mutate).
- No invented defaults stored: equipment fuel/DEF/speed start null
  (unknown until recorded), planting spacing/rates/depth null when
  unrecorded, tank-mix carrier null when untyped, and tank-mix
  `compatible` is gone — compatibility is stated not checked.
- Ownership on every child record: imagery, greenness fetch, yield
  maps, soil grids, profit analysis and work-order prescription/
  tank-mix references must name the caller's own records; imagery
  URLs must be plain http(s) without credentials.
- Record arithmetic guards: zone/pass acres cannot exceed the
  field's recorded acres, nitrogen splits must sum to target and
  applications cannot exceed it, work orders complete once and
  carry real civil dates, bins/costs/trials refuse invalid amounts.
- Benches: pest matches return keyword overlap only — no chemical
  treatment text leaves the server; `predict-yield` for a crop with
  no band table returns NOT_COMPUTED instead of an invented band;
  `dashboard-summary` average yield is per recorded harvested acre
  (null without that basis), stated in `avgYieldBasis`.
- Import: whole-file projection validation per bucket (invalid
  records skipped and counted, never filed), forged calendar
  linkage and compatibility stripped, bin inventory cannot exceed
  capacity, exact-record multiset dedupe (distinct same-name fields
  and records still file; exact re-import adds nothing).
- Deletes cascade or clear references: legacy `field-delete`
  cascades every child bucket like `fieldrows-delete-field`;
  equipment deletion clears work-order/pass equipment references.
- Design packet in Git (external design tools mirror/backfill, never a gate):
  `design/component-specs/agriculture.md`,
  `design/concept-boards/agriculture.svg`, tokens
  `--cn-agriculture-c1…c6`.

AUDIT-27 cure (builder, on the send-back): import is now a true
per-bucket allowlist projection — records rebuilt from named fields
with type normalisation (numeric strings become numbers, `perAcre`
strings become booleans), acres checked against their field (zones
cumulative), nitrogen splits/applications reconciled to target and
total, references remapped through the file's own ids or stripped
when dangling/foreign/cross-field, and earned provenance stripped
(prescription approval/author, work-order completion, equipment
telemetry freshness/levels, calendar linkage); duplicate ids in any
section and files over 10,000 records refuse whole. Zone acres are
cumulative against field acres, zero-area zones refuse, and field
shrink below zoned/pass acres refuses. Work-order prescriptions and
prescription zoneRates are field-scoped (`avgRateBasis` states the
unweighted mean). Calendar send claims before awaiting (concurrent
sends create one event) and completed orders refuse. Deletes clear
prescription/equipment/rotation references. No invented defaults:
nitrogen product/timing and split timing stay null unrecorded,
predict-yield/pest require a named crop (unknown soil is
NOT_COMPUTED, never loam), analyze-soil reads null as no-data,
tank-mix total cost is null until every component is costed, and
invalid enums/objects refuse instead of coercing. Telemetry imports
refuse all-invalid batches without stamping freshness, apply in
timestamp order, and count rejected rows; yield maps count rejected
points (over 1,000 bu/ac never averages in); profit states its
acreage/yield basis; soil grids place exactly
round(acres ÷ acresPerSample) points with the actual density stated,
all-unmatched lab imports do not stamp freshness, and lab overwrites
are counted; datetime rollovers refuse. Generic rooms surface load
errors with retry and unknown counts instead of a false empty, and
sample rows are labelled if ever shown.

AUDIT-27 pass2 cure (builder, on the second send-back): bench
defaults are gone outside the first cure list — `plan-crop` requires
a named soil with a table and a named last crop (region stays null
unrecorded, Midwest table basis stated), `track-season` requires a
named crop with a GDD table and a real, non-future plant date, and
absent field soil stays unrecorded so it never feeds a soil
adjustment. `analyze-soil` refuses physically impossible readings
(pH outside 0–14 earns no sulfur/lime advice), an all-null test
claims nothing, and partial tests name the unmeasured fields;
`predict-yield` excludes and counts history entries over twice the
crop band high instead of blending them raw. Harvest and trial
yields cap at the yield map's 1,000 bu/ac plausibility bound,
direct and imported. An imported prescription naming a ghost or
wrong-field zone is skipped whole — its rate is never laundered
into the average as rate-only. Telemetry future-dated rows reject
and count, area-worked alone records a sync without stamping
machine freshness, speed 0 clears working/transporting, invalid
fields count, and protocol is case-insensitive. A stale board
reload failure renders an amber may-be-stale banner with retry
over the last loaded board; soil lab partial re-imports merge,
preserving and naming kept fields. Completing a work order or
deleting its field during an in-flight Calendar send cancels the
send: the event created in flight is removed (or named for manual
removal if removal is unavailable), so no upcoming or orphan event
survives. Cheap P3s in the same pass: empty tank-mix components,
zero-acre planting, zone epsilon over cumulative acres (tolerance
now float-error only), zero nitrogen splits, future import
created/captured dates (provenance stripped, event records
skipped, future scheduled work still files), tiny-field soil-grid
density on recorded acres, and absent equipment/zone/prescription/
work-order/imagery kind, productivity, author, source and capture
date staying null instead of invented defaults.

AUDIT-27 pass3 cure (builder, on the third send-back):
`analyze-soil` summary keys on trend status — a high/low reading
that earns no amendment rule is named outside typical ranges, never
"within" — and invalid/future test dates refuse the analysis.
`waterSchedule` never attributes the default need/retention to an
unknown or unrecorded crop/soil (per-field NOT_COMPUTED naming the
missing table), `daysAhead` is a whole 1–31 days, and impossible
forecast values (high outside −60–140 °F, precip outside 0–20 in)
make the day NOT_COMPUTED instead of inflating irrigation. Nested
entries cap at 100 direct and imported (prescription zoneRates,
tank-mix components, nitrogen splits and applications), so the
import record cap cannot be bypassed inside one record. Telemetry
staleness is cross-batch: once timestamped state exists
(`telemetryAsOf`, also stamped by manual readings), older or
untimestamped machine rows count as `rowsStale`, never overwrite
current state, and never re-stamp freshness; the board basis names
the as-of time. Frontend bench results are keyed to the field (and
soil grid) they were computed for — yield, soil and water results
never render under another field, water gallons label the
schedule's own acreage, and absent engine hours read "not
recorded", never a recorded 0.0. Calendar: past-scheduled work
orders refuse as not upcoming, and deleting a field (either path)
removes its sent Calendar events or names the ids it could not
remove. Soil-grid explicit bounds must describe the field (within
4× recorded acres and containing its recorded coordinates) and the
density basis names the bounds area; imported planting passes must
state acres, as harvest import already required.

AUDIT-27 pass4 cure (builder, on the fourth send-back): duplicate
dates no longer let input order decide advice — same-date soil
tests with conflicting readings refuse by name (complementary or
identical readings merge into one test), a field measured in an
older test but absent from the latest is named "not in the latest
test", never "not measured", and duplicate forecast rows for one
date that disagree make that day NOT_COMPUTED naming the conflict
(identical rows compute once). Telemetry staleness covers area-only
rows: sync `areaWorkedAcres` sums applied (non-stale) rows only,
stale area is named excluded (`staleAreaWorkedAcres`/`areaBasis`),
and the sync list displays stale rows and the counted area.
Frontend bench results invalidate on any successful record
mutation, a per-key sequence/version guard stops a slower earlier
bench run overwriting a newer result, and date-only values render
as that calendar day in every timezone (no UTC-midnight shift).
Soil-grid explicit bounds that are partial or non-object refuse
instead of silently deriving different bounds, and lab averages
carry per-field denominators (`averageCounts`/`averagesBasis`,
shown as n= per field).
