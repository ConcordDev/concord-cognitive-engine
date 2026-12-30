# Forecast — The Barograph dossier

## 1. Identity and approved look

Forecast B (Weather House) was picked 2026-12-22 11:32 ET, then both
house concepts were rejected as overbearing; identity switched to
A — The Barograph, no house, no figures. Final line in
`~/workspace/lens-redesign/forecast/APPROVED-LOOK.md`:
**"Barograph approved look 2026-12-22 11:37 ET."** Concept:
`concept-barograph.webp` (held outside repo; include in later PR).
Cream drum paper, brass ends, ink-violet sole primary, solid trace,
hatched confidence band widening right ("less certain later"), pen
at now, projection beyond labelled. Rooms once: Outlook ·
Consistency · Alerts · Archive · Real Weather. No masthead, no
invented drum number/week/coordinates, no undefined consistency
percent, no ensemble bowtie.

## 2. Product job and standalone use

Two different things, kept visibly separate. (a) The Concordia
world forecast: composed weather/ecology/drift/events/factions for
a named world, 24-hour drum + ribbon, multi-day outlook, districts,
decision cards, alert subscriptions, archive, and consistency
scoring. (b) Real Weather for a real place from Open-Meteo with
source, fetch time and stale state, hourly temp/rain/wind/pressure
rows, 7-day table, saved places, saved snapshots and logged
observations compared pair-by-pair. Someone who never heard of
Concord can read the drum, set a rain alert, fetch a real place,
save the snapshot, log what happened, and see the comparison with
its basis stated.

## 3. Data model, provenance, and legacy preservation

Forecast has no `server/domains/forecast.js`; macros live inline in
`server/server.js` delegating to `server/lib/world-forecast.js`.
The Barograph adds `forecast.baro*` registrations beside the
existing forecast macros and logic in that lib — the app's own
domain files, no shared menu/top/Home/manifest/hooks. Existing
compose/recent/hourly/multiDay/regional/accuracy/archive/alert
subscriptions (SQLite `forecast_alert_subs`) and persisted
`world_forecasts` rows read through unchanged; composing archives a
row, same-second duplicates supersede in scoring. New tables:
`baro_places`, `baro_snapshots`, `baro_observations`,
`baro_calendar_receipts`, all owner-scoped. Real weather uses the
existing `forecast.realWeather` server feed cache with a new
`barograph` preset (current + hourly temp/rain-probability/wind/
pressure + daily sunrise/sunset); the browser never calls the
provider. Export carries provenance, own places/snapshots/
observations/pairings, alert subscriptions and own archived
forecasts. Old panels (WeatherForecast, MultiDayOutlook,
HourlyBreakdown, RegionalForecast, ForecastAccuracy,
ForecastArchive, AlertSubscriptions, keep menu, report helper)
remain in tree unmounted, do-not-rewire; their records are the
same stores the Barograph reads.

## 4. Honesty, privacy, and safety boundaries

- World model vs real weather never conflated: world surfaces say
  "world model"; real surfaces name Open-Meteo, coordinates,
  fetched-at and stale state, or say unavailable with reason and
  last-good time. Nothing is substituted when the provider is down.
- One hourly series everywhere: drum trace, scrubber readout and
  TIME/TEMP/HUMIDITY/CONF rows agree. The world model carries no
  rain probability, wind or pressure, so none is shown or derived.
  Temperature is the diurnal model anchored on the measured
  baseline; a world with no baseline gets a blank drum, not a trace.
- Confidence decays with lead time; the hatched band widens and is
  labelled "less certain later". No ensemble members are drawn —
  this source publishes none here.
- Consistency metric defined on its face: same kind and temperature
  drift within 5°C against the forecast nearest the 24-hour target;
  model-vs-model, not observed weather. Sample count always shown;
  no score without samples.
- Decision cards carry basis: umbrella from composed kind +
  confidence, explicitly not a rain probability; dry window is the
  driest 3 hours by modelled humidity, not a rain guarantee;
  missing kind answers Unknown.
- Alerts: weather-kind subscriptions require kinds; confidence
  floors outside 0–100% refuse; edits preserve id and fire history;
  delivery is open tabs plus periodic sweep, last-fired stamped,
  no push/email/SMS claimed. These are subscriptions against
  composed forecasts, not official severe-weather warnings.
- Snapshots require a real fetched-at; observations compare with
  the latest prior same-place snapshot, basis stated (single
  snapshot, max rain over its next 24h), never inflated into an
  accuracy score or percent. Places validate coordinates, duplicate
  names refuse, other users' records never read.
- Units operator-chosen °C/°F with exact conversion; default °C
  because the substrate is °C, no locale assumed. Record only: no
  prices, purchases or payouts anywhere in the lens.

## 5. Ecosystem connections

Counted: Calendar alert-check via existing
`calendar.events-create` dispatch, server-confirmed, deduped by
date + title in `baro_calendar_receipts`; absent/failed dispatch is
record-only and says so; no push reminder claimed. Link-only,
labelled, not counted: Earth field places, Sky tonight, Ocean
tides. Export download is content-verified in the walk.

## 6. Unsurfaced and unbuilt, named

Ensemble member traces (no source), push notifications, official
severe-weather warnings, save-as-DTU/share dialogs and quick
capture from the old lens (panels unmounted, records preserved),
world-model pressure/rain/wind (substrate carries none), baro
record import (export only), signed-out forecast, hand-drawn pen
beyond the SVG drum, manifest label/tier held for the Home pass,
concept binary held for the PR. No new font; system stacks only.

## 7. Verification

Pins first: `server/tests/forecast-barograph-honesty.test.js`
(place validation/isolation, snapshot freshness requirement,
observation pairing basis, decision basis/unknown, export
provenance/owner scope, Calendar confirm/dedupe/date refusal).
Frontend pins in `forecast-barograph.test.tsx`; the three old
page-contract suites (fab overlay, mobile strip, world-id error)
rewritten to the Barograph contract with intent preserved; panel
suites stay green unmounted. Exact-final populated TEST walk,
fresh-load true-390 every room, export content check, concept
side-by-side + critique in `~/workspace/forecast-build/`. Exact
counts in the overnight queue log entry for this lens.

Checkpoint-10 Figma refinement (2026-12-28): archetype NEW
"Instrument & Uncertainty" (observed-vs-forecast series, widening
confidence, consistency vs archived actuals). Figma section 07
saved script `forecast/figma-call1-forecast.js` — Starter MCP
limit refused Whiteboard retry once, 0 taps; section absent until
reset/upgrade, code-first. Standing fixes: strict strings/numbers
(no coercion/truncation/invented coords), identical snapshot/
observation dedupe, Calendar stale-receipt heal exactly-one with
marker, generic export rows carry baro place/snapshot/observation
once, inlineError + humaniser + refused-read named inline.
Audit 7-10 pass 2 (2026-12-28): no-baseline multi-day/hourly carry
null kind/confidence (never clear/60%), decision words carry no %;
snapshot provenance strict (future fetch, string/hex coords, unknown
source refused; saved source labelled as-reported/not
server-verified), observation future/non-boolean refused, place
delete strict id; Calendar receipt unverifiable (search
absent/inconclusive) reports not-confirmed, no duplicate; generic
export orders baro rows first and names cap omission with a
truncation row. Fail-before pins 7 server + 1 frontend.

## 8. Product Standard classification

**Not ready.** Local held build only. Readiness requires a later
push choice after the Home/stack clears, maintainer merge + deploy,
and an independent live second walk on desktop plus fresh-load
390px. Until then: built and proven locally, nothing more claimed.
