# Aviation — The Kneeboard Chart

- **Archetype:** Sectional-Style Schematic & Pilot Record (new — a
  farm schematic, watch log or catalogue layout would distort this
  work: the hero is a chart-paper schematic whose magenta route line
  exists only for a saved plan with sourced endpoint coordinates)
- **Component:** `concord-frontend/components/aviation/KneeboardChart.tsx`
- **Purpose:** A pilot's kneeboard: flight plans (draft vs saved),
  aircraft records, weight-and-balance and simplified performance
  checks, sourced briefing (METAR/TAF/NOTAM/TFR/winds/plates/chart
  editions), logbook, currency records, track logs, traffic watchlist
  and filing rehearsals. It records and briefs; it books nothing,
  charges nothing and files nothing with ATC.
- **Palette (identity colours, tokens `--cn-aviation-c1…c6`):** `#F7F1DC`, `#3D3212`, `#8A7A4A`, `#E2D9C3`, `#C2187A`, `#5B4A1F`
  Chart-paper ground, sepia ink and olive rules; magenta is the sole
  primary action colour ("Save flight plan") and the saved-route
  line; status in words, never coloured dots.
- **Rooms (once):** Chart · Briefing · Aircraft · Logbook · Currency ·
  Traffic.
- **Layout:** Chart spread — plans aggregate/search/fleet/airport
  lookup left, schematic chart centre (lat/lng grid, legend,
  "SCHEMATIC — not a sectional chart" printed on it), briefing/W&B/
  currency/logbook totals right; safety line above every room;
  390 px single column, chart scales, rooms once, no horizontal
  scroll.
- **Signature:** a magenta route line appears only when a flight plan
  is saved and its endpoint coordinates came from a named source —
  drafts and unsourced plans draw nothing.
- **States:** honest empty chart (no invented geography, tails,
  dates or "Synced"); signed-out visitors see no per-user records;
  refusals inline in plain words and change nothing; deletes arm
  first; unavailable external sources named plainly (absence never
  reads as empty sky); reload failure keeps the last board under a
  may-be-stale banner with retry.
- **Honesty:** the hero is a labelled schematic, not an FAA sectional
  — no airspace, TFR shapes, terrain or own-aircraft position is
  invented; distance is direct great-circle with basis printed, ETE
  still-air at stated TAS; METAR/TAF are raw sourced reports with
  times, NOTAM absence is never "no NOTAMs", winds aloft are a
  labelled model with valid time; W&B "within limits" only against
  recorded POH limits, missing limits cannot pass; currency is a
  labelled simplified day-count model, "no record" never current;
  filing records are rehearsals that transmit nothing, pilot name
  and certificate numbers never reach board/export; import validates
  and strips unearned provenance. Illustrative board material
  labelled, never reproduced as data.
- **Accessibility:** keyboard path with visible focus, labelled
  rooms and forms, live-region outcomes, AA contrast, colour never
  the only signal.
- **Board:** `../concept-boards/aviation.svg` (illustrative).
