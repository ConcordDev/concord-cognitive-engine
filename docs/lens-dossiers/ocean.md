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

## 8. Redesign build — The Tide Staff (approved look 2026-12-22 11:08 ET)

Local held build. Rooms once: Tides · Waves & Water · Live
Vessels · Logbook · Alerts. Weathered timber staff, enamel white,
depth-band blues, harbour red sole action.

- `staff-tide` reads NOAA CO-OPS observed `water_level` and hilo
  `predictions` for a station the user chooses (directory by state
  or saved spot station; no station assumed, Boston never
  auto-loaded). Solid waterline only to the latest observed
  reading; dashed prediction joins hilo extremes with cosine
  interpolation labelled as interpolation; gap = observed minus
  interpolated prediction at the latest reading, pinned against a
  mocked NOAA payload including a future reading that must be
  excluded. Partial failure renders the surviving product and
  names the missing one; total failure is a plain refusal with
  sanitised wording. Heights carry unit + MLLW datum; times are
  GMT from NOAA, rendered in the viewer's timezone and labelled.
- Waves & Water: Open-Meteo Marine forecast + derived surf score
  (weights and 12:00 GMT slice stated, not a safety verdict),
  NDBC buoy, entered-value wave calculator (params now accepted,
  formulas stated), salinity profile from entered readings
  (missing values dropped, never defaulted to 35 — pinned).
  Marine-ecosystem count-based health verdict dropped, named.
- Live Vessels: AIS not-connected state is the honest surface
  until an operator configures AISHub on the server; no vessel
  count/dots/sample. Board carries only `aisConfigured` boolean.
- Logbook: spots/sessions over existing records, counts and
  rated-average basis reconcile, JSON export/import dedupe
  (alert on/off travels), session CSV/GPX downloads.
- Alerts: saved rules with working on/off toggle (`staff-alert-
  toggle`) so toggle, counts, and check agree; check re-reads
  NOAA predictions, notify = tide minus lead; Calendar window
  confirmed+deduped from the checked prediction. Nothing is
  pushed to a phone from this lens, stated in the room.
- Unsurfaced named: spot map, NWS feed ingest, Wikipedia,
  realtime/insights furniture (old panels unmounted, records
  preserved), manifest label held for Home pass.
- **Not ready:** push choice after Home/stack, maintainer
  merge/deploy, independent live second walk desktop +
  fresh-load 390px. Local proof in
  `~/workspace/lens-redesign/OVERNIGHT-QUEUE-LOG.md` and
  `~/workspace/ocean-build/`.

## 9. Figma-50 refinement — Staff Gauge & Slack-Water Record (lens 20/50, 2026-12-28)

Concept board first (local, illustrative labelled; Figma section 20
script saved for backfill, guide-not-gate). Archetype NEW Staff
Gauge & Slack-Water Record: waterline only to server observed
level, dashed prediction interpolation labelled, gap in plain
words from one computation. Archive Tide Staff patch applied
3-way clean on Sky head, base main b90837755; no security notice.

- Inventory counted at source: 31 ocean macros (25 pre-archive +
  staff-board/tide/alert-toggle/export/import/calendar). UI wires
  21; unsurfaced 10 named: tidalPrediction, marineEcosystem,
  noaa-tide-prediction, noaa-water-level, spot-update, spot-list,
  session-list, ocean-dashboard, feed, sea-surface-temp (records
  preserved; staff macros supersede the tide/logbook reads).
- Standing hardening: strict/atomic no-coercion writes (unknown
  fields refused, updates validate-all-first; kind/rating/
  tideType/leadMinutes no longer default/clamp — pin-contracts
  depth + spotlog + honesty calendar named), identical dedupe,
  import strict whole-refuse caps 500/2000/500 duplicate/reserved
  ids unknown session→spot refs 2MB reconcile buckets (changed
  same-id rows land, sessions relink linkage-only without
  duplicating the log), legacy clone-reconcile named
  legacyReconciled stored byte-preserved own export reimports,
  spot delete unassigns sessions (log preserved, was cascade),
  calendar per-slot lock search-verified heal exactly-one
  unverifiable-not-confirmed, generic export counts-only masked
  excludeStateLeg, inlineError+humaniser every UI call, dirty
  guard, export provenance truthful (spot coordinates/notes
  travel; NOAA/AIS source data does not).
- AUDIT-20 pass 2 (P2-1..5 + CSV/object-cap minors, pins failing
  on ec86854f7): surf score missing swell/period/chop/wind is
  NOT_COMPUTED score/rating null with named missingInputs and
  null components, never zero-filled; empty/non-numeric
  coordinates refuse in marine-forecast/surf-score/SST (incl.
  points[])/AIS/waveAnalysis instead of becoming 0,0 (explicit
  0,0 stays caller-chosen); import session spotName is
  server-derived from the landed spot it links to; Beaufort
  bands run to 12 (>=64 kt, negative wind null) and salinity
  readings outside depth 0-11000 m / salinity 0-45 are dropped
  and named, never averaged into a verdict; calendar dedupe
  identity is the exact title+start+end+description window
  (pre-fix title+start receipts verify against the exact end or
  stay unconfirmed, heal exactly-one preserved); session CSV
  text cells are formula-guarded and import object payloads
  obey the same 2 MB cap as file text.
- Record only; no shared chrome. Not ready until split PR, merge,
  deploy, independent live second walk desktop + fresh 390.
  Independent audit next; lens 21 after.
