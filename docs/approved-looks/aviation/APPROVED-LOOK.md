# Aviation — The Kneeboard Chart (A, picked Ramaj 2026-12-22 18:02 ET)
Status: concept shown, PENDING approval. No product sheet; features from aviation.md
(ForeFlight-class: aircraft, logbook, flight plans, METAR/TAF/NOTAM, W&B,
performance, currency, track logs, live traffic OpenSky).
Concept: concept-kneeboard.webp

## Layout
Sectional-chart route hero filling workspace except slim top bar + icon rail;
no masthead. Rooms once: Chart · Briefing · Aircraft · Logbook · Currency ·
Traffic. Left: flight plans aggregate 24 + "+19 more — search to narrow",
status in words Draft/Saved/Briefed; aircraft fleet aggregate; airports search.
Centre: VFR sectional, magenta route, airspace rings, TFR hatched + labelled,
chart legend, caption "A route line appears only when a flight plan is saved."
Right: Briefing METAR/TAF/NOTAMs each source + issued timestamp, plain-words
summary, winds aloft; Weight & Balance envelope, weights reconcile
(1,670+342+40+228=2,280 vs 2,550 limit), "Within limits — checked against
this aircraft's limits"; Currency medical/flight review/night in words + days;
Logbook totals by category. Sole magenta primary "Save flight plan".
Safety honesty: "Planning aid — check official sources before flight. Not
filed with ATC unless filing is confirmed." Ecosystem Forecast · Atlas
airports · Calendar · Files. Distinct from Agriculture Field Rows (chart
paper/airspace vs aerial crop rows).

## Render nits — do not reproduce
- Invented geography: San Francisco/Class B misplaced, KPAO labelled
  "Palo Alto (Moffett)" (Moffett is KNUQ), airport positions scrambled —
  real chart data only, labelled source + edition/current-to date.
- Route legs 28+22=50 NM reconcile but leg times 12+10 min ≠ 1h05 total;
  "407° net" nonsense heading; "1,22 kt" garbled waypoint label.
- Aircraft position marker shown during draft planning — position only from
  a real labelled source (device/OpenSky), never implied.
- Invented tail numbers, dates, JM avatar, "Synced" unverified.
- CG envelope axes garbled (35/43/42/48); night currency "12 landings
  needed" implausible — currency from real logbook rules.
- Coloured status dots beside sole magenta action; magenta airport symbols
  are chart convention, keep action colour distinct in build.
- Briefing figures illustrative; every METAR/TAF/NOTAM from real feed with
  source + timestamp, stale data labelled stale.
Kneeboard Chart approved Ramaj 2026-12-22 18:03 ET.
