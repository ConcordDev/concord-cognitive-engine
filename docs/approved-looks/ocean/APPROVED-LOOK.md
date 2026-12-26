# Ocean — The Tide Staff (draft, pending Ramaj approval)

- Picked: Ocean A — The Tide Staff, Ramaj 2026-12-22 09:36 ET.
- Concept: `concept-tidestaff.webp` (generated 2026-12-22, no code).
- Rooms: Tides · Waves & Water · Live Vessels · Logbook · Alerts (one tab strip).
- Identity: harbour tide gauge — weathered timber, enamel white, depth-band
  blues, harbour red sole action, Archivo Expanded/Atkinson/Spline Mono
  direction. Signature: waterline rises to server-returned observed level,
  prediction dashed, gap labelled in plain words.

## Layout in concept
Full product area except slim top/side bars, no masthead. Distinct full-width
tide-curve hero: timber tide staff with enamel depth markings at the curve's
left edge, solid observed waterline, dashed prediction, gap callout
"0.2 m above prediction · Observed 2.8 m · Predicted 2.6 m", now marker,
high/low tide markers, Observed/Predicted legend, source + freshness
("NOAA tides · updated 6 min ago"). Station strip under the curve (selected
station + two alternates with distance, source/station/freshness). Below:
Waves & Water panel (wave height, period, water temp, wind, sparklines,
NDBC/Open-Meteo sources named with freshness); Live Vessels panel with honest
"AIS feed not connected yet — connect to see live vessels / Connect AIS" and
"Live positions unavailable" (no fake live data); Alerts & Logbook panel
(alert toggle, next alert time, last log entry, Add log entry). Plain
next-step bar "Next: high tide at 4:12 PM · good launch window from 2:30 PM"
with sole harbour-red primary "Set tide alert". Bottom ecosystem strip:
Places in Earth · Night sky in Sky · Tide alerts in Calendar · Logbook files
on your computer.

## Render nits — do not reproduce
- Invented content: "Port Isaac Harbour", Tue 14 May date, station 9455517,
  buoy 44013, all heights/times/distances/values illustrative only.
- Curve honesty: solid observed fill runs into the future past the now
  marker — observed is solid only up to now, future is dashed prediction
  only. Now marker sits before its 2:06 PM label on the axis; observed
  2.8 m headline vs ~2.2 m at the marker, high tide 3.4 m label vs ~3.05 m
  curve peak — numbers must agree with the plotted series from the server.
- Sidebar duplicates rooms (Tides/Charts/Places/Vessels/Logbook/Alerts)
  beside the top tab strip, and Charts/Places are not rooms — rooms live in
  one place only.
- "12 vessels nearby" shown while AIS is not connected — no vessel count
  until a real feed is connected; vessel dots on the map likewise drop or
  are clearly a labelled sample.
- Alert toggle off beside "Next alert: 3:12 PM" and a "Set tide alert"
  primary — toggle, next-alert text, and primary action must agree from
  real alert state.
- "Logbook · stored on this computer" unverified copy; "The Tide Staff ·
  harbour data, plain language" footer wordmark drops. Metric units are
  locale-dependent — units follow the user's setting.

Status: pending Ramaj approve/change. No coding.
Tide Staff approved Ramaj 2026-12-22 11:08 ET.
