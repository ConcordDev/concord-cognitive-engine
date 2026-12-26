# Ocean — lens dossier

## 1. Purpose

Ocean is Concord's marine-operations lens: real NOAA tide predictions
and observed water levels, Open-Meteo marine forecasts, NDBC buoy
observations, live vessel positions (AIS), and a personal
dive/surf/fishing logbook (spots + sessions) with tide alerts. Its
data is real in the checkable sense — live external feeds with named
sources, per-panel. One macro namespace (macro.ocean, 25 verbs at
limit 100, cross-check #35) backs tides, waves, live-marine, and the
logbook; live_tides rides free-api-live.js beside it.

## 2. Layout map

- **Tides view**: NoaaTidesPanel (the "NOAA · Tides · <station>" top
  panel — live_tides, station-local times) · TidePredictions (NOAA
  CO-OPS hilo predictions, GMT) · TideActionStack (five actions over
  a loaded prediction set) · NoaaStationExplorer (the station
  directory).
- **Waves & Water view**: WaveEcosystemPanel (waveAnalysis +
  marineEcosystem) · TidalSalinityPanel ("Station tides & salinity
  profile" — tidalPrediction + salinityProfile behind a shared
  Analyze).
- **Live Marine view**: LiveMarinePanel with seven sub-tabs —
  Marine Forecast (Open-Meteo) · Live Vessels (AIS) · NDBC Buoy ·
  Surf Score · Sea Temp · Tide Alerts · Logbook Export.
- **Logbook view**: SpotLog (spots, sessions, export) + the lens
  feed button. **Map view**: logged spots on a Leaflet map.
- Page furniture: RealtimeDataPanel (ocean-dashboard insights) ·
  LensFeedPanel · Wikipedia oceanography panel · header DTU export.

## 3. Data

- **Predictions**: NOAA CO-OPS `predictions` product, hilo interval,
  datum MLLW — requested with time_zone=gmt by noaa-tide-prediction
  and with time_zone=lst_ldt (station local) by live_tides. The two
  bases are both correct; they differ by the station's offset.
- **Observations**: NOAA CO-OPS `water_level` product (6-minute
  readings, GMT, MLLW) via noaa-water-level; the station directory
  (303 water-level stations with coordinates) via noaa-stations
  (NOAA MDAPI).
- **Forecast**: Open-Meteo Marine hourly series (wave/swell/wind-wave
  heights, periods, directions, SST) via marine-forecast.
- **User records** (the domain's registered persistence, per #35(c)):
  spots (spot-add/list/delete), sessions (session-log/list/delete +
  session-export), tide alerts (tide-alert-add/delete;
  tide-alerts-check RE-FETCHES the next tide from NOAA rather than
  reading a stored one). Fetched panel state is page-lifetime state
  (views stay mounted once visited — the S3 construction).
- **AIS**: ais-vessels via AISHub — requires the AISHUB_USERNAME
  credential, absent in production (named-held, ops/founder
  register); the surface discloses the blocker in words on the pull
  path.

## 4. Core actions — marked with evidence

- **Read the top tide panel** — WORKING (live-verified repeatedly:
  Boston auto-loads, source timestamped; the panel's envelope
  misread — S1's original substance — was cured in batch #2194 and
  its header comment carries the note).
- **Load predictions** — WORKING (8 Boston events, heights matching
  the top panel exactly, Review 2 cycle Part 1).
- **Get marine forecast** — WORKING (chart + "Peak wave: 0.3m" load
  on the entered coordinates, both sittings).
- **Current conditions (observed water level)** — ABSENT on the live
  build, BUILT in this batch (S1): no surface called
  noaa-water-level, though the verb is registered and live-verified
  (Boston latest 2.902 m MLLW, 2026-12-02 11:24 GMT, probed from
  this seat). The Marine Forecast tab now resolves the nearest
  water-level station to the entered coordinates and renders its
  latest reading in a Current conditions block, GMT-labelled; a
  failed read renders as words in the block.
- **Station panel Analyze** — PARTIAL on the live build, REPAIRED in
  this batch (S4 remainder): the Water Column computed on the first
  attempt; the tide half refused because the station state
  initialised empty while the field displayed 9414290 as its
  placeholder (DOM-verified: value "", placeholder "9414290"). The
  state now initialises to the standing value.
- **Tide alerts** — WORKING (S2 verified fixed on two sittings:
  each row's countdown equals its own displayed event minus the
  entered lead, within ticking rounding; rollover correct).
- **Zone labelling (F8 remainder)** — REPAIRED in this batch: the
  Predictions panel and the alert rows printed GMT times with no
  zone label anywhere (the only "times GMT" text lived in the
  station panel's help text and its Analyze output). Labels added:
  Predictions ("Prediction times are GMT · datum MLLW"), alert rows
  ("@ <time> GMT"), the top panel ("Times in station local time"),
  the actions panel's Next line ("GMT").
- **AIS pull** — NOT RUN-by-environment (named-held): the pull
  discloses "Live AIS requires an AISHub contributor username — set
  AISHUB_USERNAME. Free at aishub.net." (400 on /api/lens/run);
  blocker AISHUB_USERNAME, owner the ops/founder register.
- **Ask** — WORKING (correct, zone-labelled, sourced: "The next
  high tide in Boston is today at 5:53 PM EST, reaching 2.85 meters.
  Source: NOAA CO-OPS Tides & Currents, station 8443970.").
- **Assistant** — FAILING (platform genus #21): the stock
  empty-answer fallback; the Assistant's own greeting discloses it
  is not grounded in this lens's records. Not a lens-local repair.

## 5. Check specs

- Forecast + conditions: enter 42.36 / −71.05, Get marine forecast —
  the chart loads AND the Current conditions block renders Boston
  (8443970) with its latest observed level and a GMT-labelled time;
  block a conditions read and the block states the failure in words.
- Labels: every surface printing a tide time names its base —
  Predictions GMT, alert rows GMT, top panel station local, actions
  Next GMT, station-panel output "(GMT, MLLW)" (standing).
- Station panel: first Analyze (no typing) computes tide
  predictions for 9414290 alongside the Water Column.
- Alerts: a row's countdown equals its displayed (GMT) event minus
  its lead.
- Unit gates shipped with this repair:
  concord-frontend/tests/ocean-batch1-repairs.test.tsx (4) — the
  pre-existing ocean suites (build-slices 4 · page-state 1) stay
  green on the patched components.

## 6. Known gaps

- The AIS leg stays unexercised until an ops credential exists
  (AISHUB_USERNAME) — the surface's disclosure is the honest state,
  not a defect.
- ocean-009 (the Live Feed admitting origin-less rows by tag) is
  named-held for the shared-layer call (global-feed genus) — it
  does not block this lens's count.
- The Activity feed does not name this lens's writes by name (the
  platform form; the failed-write recorder cure shipped with the
  expedition-journal repair in this same batch).
- The Tide actions panel formats its times through the viewer's
  locale helpers; the printed digits are the GMT wall time and are
  now labelled as such, but a locale-formatted date line elsewhere
  in its outputs (briefs/exports) follows the viewer's clock — a
  texture to settle if the panel's outputs are ever re-based.
- Sub-40px targets at 390px are shared-shell chrome only (verified
  2026-12-02, this seat); no horizontal overflow.

## 7. Redesign notes

- No visual decisions are made here (founder decides look and feel).
- The lens's record carries a pricing lesson the redesign should
  keep: per-panel, per-verb — NOAA's predictions and observations
  are distinct products with distinct endpoints, and reachability
  is per-endpoint; no panel may claim a source unreachable while
  siblings read it (the class's honesty bound, S1).
- The two time bases (GMT predictions, station-local observations
  panel) are both legitimate mariner conventions; the defect was
  never the bases but the missing labels. Any redesign keeps a zone
  label on every printed tide time.
- The fetched-state lifetime construction (views stay mounted once
  visited) is load-bearing for the Tides view's behaviour and
  should survive redesign intact.
- The family's most connected lens (competitor inventory of
  record): its chains close — spot → score → map, alert reading the
  same predictions the panel shows. The redesign surface is the
  state management and labelling layer, not the wiring.
