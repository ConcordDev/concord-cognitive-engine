# Automotive lens dossier — The Glovebox

Approved look: Glovebox, maintainer 2026-12-22 17:43 ET
(`~/workspace/lens-redesign/automotive/APPROVED-LOOK.md`,
`concept-glovebox.webp`). Dove-grey dashboard plastic, chrome latch,
clear vinyl sleeve, owner's-manual booklet, clipped thermal receipts,
windshield service sticker. Washer-fluid blue is the sole action
colour. No brand logos or photos; sleeve/manual/receipts are
typographic, built from the operator's own records.

## 1. What it is

Your own vehicle record — explicitly **not a live link to the car**.
Vehicles, fuel fill-ups, EV charge sessions, services, schedule,
paperwork (documents + renewals), money, trips, shops, appointments,
OBD readings and attachments, all operator-entered. Nothing is
booked, bought, paid or renewed here; shops/appointments are records,
and money is a record in an operator-set currency (blank until set —
no locale or currency is assumed, and older amounts entered without
one are named as such).

## 2. Rooms

Garage · Fuel & Charge · Service · Paperwork · Money · Light on ·
VIN check, once, in one nav. Garage: household aggregate with search
that narrows (exact "Showing X of Y"), vehicle cards (plate chip,
derived odometer, next service, nearest paperwork in days-words),
the glovebox hero (sleeve / manual / receipts / sticker), fuel and
service summaries, right rail Paperwork renewals + Money this year +
export/import/currency. Fuel & Charge: fill/charge log + trips.
Service: record service, schedule/reminders, timeline, typical-
intervals reference. Paperwork: unified sleeve, attachments,
add document, track renewal. Money: year categories, manual expense,
compare from records, cost of ownership from stated inputs. Light on:
DTC lookup, OBD readings, repair estimate from stated numbers, shops,
appointments. VIN check: NHTSA vPIC decode + NHTSA recall lookup.

## 3. Where the numbers come from

- **Odometer is derived**: max of the vehicle record and every
  fuel/service reading. A reading below an earlier record in date
  order is flagged out-of-order, never silently reordered, and does
  not lower the derived odometer.
- **Sticker prints only from a recorded service**: latest service +
  its matching schedule interval gives next-due odometer/date, with
  the basis stated. No service, no sticker — a dashed empty state.
- **Overdue/due-soon is server-derived** from schedule interval +
  last-done (explicit or matching service) against derived odometer
  and an explicit `today`; due-soon is ≤500 distance units or
  ≤14 days. The typical-intervals reference shows intervals only and
  claims no due state, because last-done is not part of it; the
  owner's manual wins.
- **Economy**: petrol only from full-tank pairs (pair distance over
  the later fill's volume), partial fills excluded and counted in
  the basis. EV only from logged charge-session pairs (distance over
  later-session kWh). No charge percentage, range or telemetry is
  recorded, estimated or shown.
- **Paperwork days-left** from the expiry the operator stated;
  expired sorts first; cover is not verified and nothing renews
  itself. Policy numbers are masked to last 4 on the board.
- **Money reconciles**: year categories sum to the year total.
  Fuel/service expense mirrors are labelled by source and delete with
  their source record; manual expenses delete directly. Compare
  declares no winner. Cost of ownership uses stated purchase/current
  values only, and its month count runs from when the vehicle was
  added to Concord — labelled, not a purchase date.
- **VINs are masked** on the board (last 4). The export carries full
  VINs/plates/policy numbers and says so in its provenance: keep it
  private. Import dedupes vehicles (name + VIN/plate identity),
  fuel and service rows, recreates expense mirrors once, and names
  rejected rows.

## 4. Light on, OBD, shops

DTC lookup is the built-in SAE J2012 reference (unknown codes get a
labelled generic interpretation): plain words, likely causes,
guidance, urgency, and a reference cost range that is **not a quote**.
It is **not a diagnosis**; flashing light / overheating / oil /
brake warnings say stop and get help. OBD readings are dongle-
reported, timestamped records imported as JSON — latest per metric
with its timestamp, never presented as live streaming. Repair
estimate is arithmetic on stated parts/labour only (the macro's
assumed tax and recommendation are not surfaced). Shops are the
operator's list; address search is OpenStreetMap Nominatim, sourced
in the UI, and an outage is named plainly with manual entry still
available. Appointments are scheduled records — the shop is not
contacted, booked or confirmed by Concord.

## 5. VIN and recalls

Decode is NHTSA vPIC with source + checked date; the VIN is sent to
NHTSA and successful decodes save to the operator's report list.
Decode only: title, finance, write-off, mileage and ownership
history are **not** checked and no such claim is made. Recall lookup
is NHTSA by make/model/year with source + checked date; a listing
does not prove this vehicle is affected or fixed, and zero results
are the lookup result, not a guarantee. Provider outages surface as
plain "unavailable right now" copy, never raw upstream errors, and
no result renders while the field is empty.

## 6. Connections

Counted: **Calendar** reminders for service due dates, paperwork
expiries and appointments via `glove-calendar` — server-confirmed,
receipt-deduped on title+date, impossible dates refused, record-only
named if dispatch is absent; a reminder is not a booking or renewal.
**Files** via glovebox export download (content-verified, VIN
warning in provenance) + import dedupe. Link-only, labelled, not
counted: Atlas (shops are the operator's list here; geocode is
OpenStreetMap), Wallet (money here is the vehicle record).

## 7. Registered but not shown

Named in the footer/dossier, records preserved: predictive
due-dates from driving rate (schedule due is derived instead);
generic `fuelEfficiency` calculator (economy derives from the log);
NHTSA recall feed ingest (`feed` writes DTUs, not glovebox records);
live OBD streaming; title/finance/write-off history; booking or
paying shops; maps (paperwork identity, not Glovebox Map);
`compare-vehicles` macro (compare derives from board records, no
winner); shops/appointments are exported but not yet imported;
legacy dashboard-summary USD assumption not surfaced. Old automotive
panels (GarageSection, AdvancedToolsPanel, VinDecoder,
FuelRepairPanel, VehicleHistory, AutomotiveActionPanel) unmounted,
do-not-rewire. Manifest label/icon held for the Home pass (shared
file, out of app-own scope). Concept binary held outside the repo.

Figma-refine 12/50 (2026-12-28): archive `dd27b6507b` applied
3-way onto Fashion stack; archetype NEW "Vehicle Paperwork &
Service Record" (own record, not telemetry; Records custody /
Instrument distort glovebox paperwork). Figma section 12 gated
Starter limit, script saved, no retry. Standing guards
(fail-before 4 server + 1 frontend): strict/atomic vehicle +
fuel/service + settings, civil dates, import 200 cap +
reconcile + bad fuel date named, Calendar marker/eventId heal
exactly-one (unverifiable not confirmed), generic export
provider excludeStateLeg with VIN/plate/policy masked (full
values only in glove-export with warning), inlineError +
gloveWords, 40px floor.

## 8. Product Standard classification

**Not ready.** Built locally on current main, held unpushed. Ready
requires: maintainer push choice after the Home/stack clears, merge and
deploy by maintainer, then an independent live second walk on desktop and
fresh-load 390px. Local proof (exact-final walk, fresh-390, server
and frontend test counts, concept critique) is recorded in
`~/workspace/lens-redesign/OVERNIGHT-QUEUE-LOG.md` and
`~/workspace/automotive-build/`.
