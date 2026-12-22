# Forecast — The Weather House (draft, pending Ramaj approval)

- Picked: B — The Weather House, over recommended A Barograph,
  Ramaj 2026-12-22 11:32 ET.
- Concept: `concept-weatherhouse.webp` (this folder). No code.
- Rooms: Outlook · Consistency · Alerts · Archive · Real Weather,
  one tab strip only; slim icon rail, no duplicate room labels.
- Identity: folk weather house as a precision instrument, not a toy —
  warm pine timber, cream enamel, slate roof, brass fittings, carved
  sun/rain figures on a rotating platform. Deep pine green sole action.
  Kept apart from Ocean Tide Staff / Sky Dome: no tide staff, no dome dial.
- Layout (distinct): house hero left-center filling the workspace except
  slim top/side bars, no masthead/wordmark. Plain readout beside it:
  "Rain likely from 3 PM · 70% chance", "Figure position = rain
  probability", probability slider sun↔rain, platform/next-change/
  mechanism stats. Figure position is driven by the real forecast
  probability — it is a readout, never decoration.
- 24-hour ribbon full width under the house: temperature curve,
  rain-probability bars, wind, sunrise/sunset, now marker, past muted,
  hatched confidence band widening later ("less certain later").
- Right rail: Right now (source named, e.g. Open-Meteo + freshness),
  Confidence in plain words (high until evening, medium after),
  Alerts with toggles, Consistency forecast-vs-actual (yesterday
  forecast vs actual + 14-day accuracy), Archive past forecasts &
  actuals. Plain next-step bar + sole green "Set rain alert".
- Ecosystem strip: Field places in Earth · Tonight in Sky ·
  Tides in Ocean · Alerts in Calendar.
- Confidence honest: band + words, never a single certain number for
  later hours; consistency measured against archived actuals.

## Render nits — do not reproduce

- Both figures fully out at once — platform position must visibly encode
  the probability (rain figure partway out at 70%, sun retreating);
  "42° turned" vs 70% slider scale unexplained — one scale, labelled.
- "Mechanism: Rotates / daily forecast" vague — figures update with each
  forecast run/refresh, state the real cadence and last-updated time.
- Temperature labels inconsistent with curve (71° → 79° → 66° spike the
  curve does not show) — labels, curve, and bars from one series.
- Sunrise/sunset labelled twice (ribbon header + axis); x-axis mixes
  clock times and wind mph in one row — separate labelled rows.
- Frost alert "tonight · possible" beside 60° overnight low and 8:04 PM
  sunset — alert, temps, and season must agree from real data.
- "14-day accuracy 92%" undefined — define the metric (e.g. within 3°
  of actual) or drop the percent; invented values/times illustrative.
- "Current location" with no place named — real selected place shown;
  units follow user locale (°F/mph here).

Status: pending Ramaj approval.

## v2 — more advanced, cleaner, intuitive (Ramaj change, 2026-12-22)
- Concept: `concept-weatherhouse-v2.webp`. Pending Ramaj approval.
- Clutter cut: house hero + probability track, hourly scrubber,
  three plain decision cards only, sole "Set rain alert".
- Figure position clearly encodes probability: rain figure mostly
  out, sun retreating, single Sun 0% → Rain 100% track marker at
  70%, caption "Figure position = 70% chance of rain from 3 PM".
- Hourly scrubber: draggable handle (3 PM tooltip) over 24h ribbon,
  temp curve + rain bars, hatched "less certain later" band,
  separate TIME/TEMP/RAIN %/WIND rows; scrubbing moves figures.
- Decision cards: "Should I carry an umbrella? Yes — rain likely
  3–6 PM", "Best dry window", "How sure is this?" with model
  ensemble strip (5 models agree until 6 PM, then spread).
- Ecosystem strip kept. Rooms once, Outlook active, no masthead.

### v2 render nits — do not reproduce
- Invented "Tue 14 May" date; values/times illustrative, source
  freshness from real fetch, place name shown in real build.
- Scrubber tooltip "3 PM · rain 70%" sits over a highlighted 60%
  column with duplicated 3 PM label — handle, column, tooltip,
  figure track all from one hour/probability.
- "Best dry window after 7 PM" beside 50% rain at 7 PM / 30% at
  8 PM — decision cards computed from same series, threshold named.
- Ensemble lines start spread, pinch to agreement, spread again
  (bowtie) — real ensemble spread grows with lead time; label real
  model names, not Model A–E.
- "Rain figure"/"Sun figure" annotation labels are concept-only;
  figures' out/in fraction must match the track percent exactly.

## Switch to A — The Barograph (Ramaj, 2026-12-22)
- Weather House v1/v2 rejected: house overbearing. Identity switched
  to A — The Barograph, no house/figures. Concept:
  `concept-barograph.webp`. Draft, pending Ramaj approval. No code.
- Layout: barograph drum chart hero filling workspace except slim
  top bar + icon rail, no masthead. Cream drum paper, brass ends/pen
  arm, ink-violet trace solid observed, forecast continues with
  hatched confidence band widening right ("less certain later"),
  drift callout "Falling — rain likely from 3 PM".
- Rooms once: Outlook · Consistency · Alerts · Archive · Real Weather.
  Place + source chip (Open-Meteo, freshness) in slim top bar.
- 24h ribbon under drum: temp curve, rain bars, separate TIME/TEMP/
  RAIN %/WIND rows, hourly scrubber, now marker, past muted.
- Right rail decision cards: umbrella yes/no, best dry window,
  how sure (model ensemble), Consistency forecast-vs-actual,
  rain alert toggle, sole ink-violet "Set rain alert".
- Ecosystem strip: Earth · Sky · Ocean · Calendar.

### Barograph render nits — do not reproduce
- Scrubber handle sits ~6 PM while tooltip/highlight say 3 PM —
  handle, column, tooltip from one hour.
- Pen tip at 3 PM (future) while NOW marker 10:24 AM — pen at now,
  forecast trace beyond is projection, labelled.
- Ensemble bowtie (spread→pinch→spread) — real spread grows with
  lead time; label real models/members from source.
- "Consistency score 92%" undefined — define metric or drop percent.
- Invented Drum No. 042 / Week 38 / coordinates / values; freshness
  from real fetch. "THE BAROGRAPH" chart label is concept-only,
  no masthead/wordmark in build.
- Temp curve labels vs TEMP row disagree late (9 AM 64° vs 62°) —
  one series everywhere.
Barograph approved Ramaj 2026-12-22 11:37 ET.
