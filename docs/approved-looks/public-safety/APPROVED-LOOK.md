# Public Safety — A The Dispatch Board (draft, pending Ramaj approval)

Concept: `concept-dispatchboard.webp`
Picked: A Dispatch Board, 2026-12-22 18:04 ET. No product sheet; pitched from
`emergency-services.md` features (incidents, units, dispatch lifecycle
available→dispatched→en_route→on_scene→clear, triage queue, incident timeline,
nearest-unit, readiness rollup, USGS quake feed).

## Layout
Calm light CAD map board filling the workspace except slim top bar + icon
rail; no masthead in build, no alarm wall / red flashing / dark ops room,
distinct from Aviation Kneeboard Chart (no sectional chart, no magenta) and
Security Night Watch Desk (light board, not a night log).
Rooms once: Board · Incidents · Units · Triage · Timeline · Readiness · Quakes.
Centre map hero: incident pins, unit badges (EMS/Fire/Patrol), selected
incident with nearest-unit route. Signature caption: "A unit moves only when
its status is confirmed — nothing moves on a guess."
Left triage queue aggregate 18 open = 3 High + 7 Medium + 8 Low, priority in
words, search + "+12 more — search to narrow", status in words, no face wall.
Right units aggregate 24 = 9 Available + 4 Dispatched + 6 En route + 5 On
scene, grouped EMS/Fire/Patrol; readiness Ready/Stretched in words; nearest
unit distance/ETA labelled Estimate; sole dispatch-blue primary
"Dispatch nearest unit", status confirmed before moving.
Bottom selected-incident timeline Received → Triaged → Unit dispatched
(pending confirmation) → En route → On scene; Earthquake feed card sourced
USGS with updated time.
Honesty banner: "Planning and coordination board — not an official emergency
service. In an emergency call 911." No official seals/badges, no prices.
Ecosystem: Atlas sites · Calendar shifts · Messages units · Files reports.

## Render nits — do not reproduce
- "Atlas / Public Safety Platform" masthead — Atlas is a different shelf app;
  no redundant lens title in build.
- Invented Jordan M. dispatcher, JM avatar, Tue 14 May date, incident ids,
  place/street names, unit ids, quake details — all illustrative.
- "All systems normal" unverified status; green dots beside sole blue action.
- Route line drawn to selected incident while timeline says dispatch pending
  confirmation — in build a recommended route must be labelled as a
  recommendation, and a unit marker moves only on confirmed status.
- Service sub-counts (EMS 3 Available · 2 En route of 8, etc.) do not sum to
  service totals or the 24-unit status split — one counting rule in build.
- Readiness 14 Ready + 10 Stretched = 24 but basis unstated — derive from
  roster with the rule shown.
- Only 5 incident pins on map for 18 open with no "+13 more / zoom" note —
  cluster/aggregate note required at scale.
- High-priority medical waiting 12 min beside lower priorities — triage order
  and waiting times must agree with server queue.
- Metric km / 250 m scale — units from user locale.
- "Board v2.4" footer version invented.
Dispatch Board approved Ramaj 2026-12-22 18:04 ET.
