# Public Safety — The Dispatch Board

- **Archetype:** Calm CAD-Style Coordination Board & Dispatch Record
  (new — a kneeboard chart, night watch log or field-rows layout would
  distort this work: the hero is a light schematic board whose dashed
  recommendation line exists only for a kind-matching available unit
  with a recorded position, and a unit marker moves only when its
  position record is updated)
- **Component:** `concord-frontend/components/emergency-services/DispatchBoard.tsx`
- **Purpose:** A person or agency crew records incidents and units,
  sees an honest triage order and schematic board, gets a kind-fit
  nearest recommendation with its estimate basis, confirms dispatch
  and status changes as records, shares incidents with consenting
  agencies, and reads sourced USGS earthquake data. It pages nobody,
  routes nothing on roads, tracks no live position, and is not an
  official emergency service — the 911 boundary stands above every room.
- **Palette (identity colours, tokens `--cn-public-safety-c1…c6`):** `#E8EEF5`, `#173A5E`, `#64748B`, `#D7E2EE`, `#1D5FD6`, `#B91C1C`
  Pale board ground, deep dispatch-navy ink, slate rules and grid;
  dispatch blue is the sole primary action colour ("Dispatch nearest
  unit" / "Confirm dispatch") and the dashed recommendation line;
  red only for the 911 boundary and delete consequences; status in
  words, never coloured dots.
- **Rooms (once):** Board · Incidents · Units · Triage · Timeline ·
  Readiness · Quakes, plus a board-scope selector (personal / agency).
- **Layout:** Board spread — triage queue aggregate/search left,
  schematic lat/lng map centre (legend, "SCHEMATIC — recorded
  positions only, no live GPS" printed on it, positioned/unpositioned
  counts in the caption), units grouped EMS/Fire/Patrol/Support +
  readiness + confirm-before-dispatch right; selected-incident detail
  and recent timeline below; 911 banner above every room; 390 px
  single column, map scales, rooms once, no horizontal scroll.
- **Signature:** "A unit moves only when its status is confirmed —
  nothing moves on a guess." A recommended route is dashed and
  labelled estimate; assignment exists only after Confirm dispatch.
- **States:** honest empty board (no invented incidents, units,
  dispatcher, dates or "all systems normal"); signed-out visitors see
  no per-user records; refusals inline in plain words and change
  nothing; deletes arm first and the server refuses active records;
  unavailable USGS feed named plainly (a quiet feed is never an
  all-clear); reload failure keeps the last board under a may-be-stale
  banner with retry; invalid stored records excluded and counted.
- **Honesty:** counts reconcile on one basis per scope (bands sum to
  open; status/kind sums equal roster; positioned + unpositioned =
  totals); triage score and board-rule breach are this board's
  sorting rules, not clinical/official standards; readiness is roster
  availability only with its rule printed; nearest-unit is kind-fit
  first then straight-line haversine, ETA an estimate at 50 km/h;
  no position means no pin and no ranking; mutual aid needs target
  consent and real records both sides; Calendar follow-up is the
  counted ecosystem transfer (populated, verified, deduped,
  provenance + 911 boundary), Atlas/Messages link-only/not-wired
  named; import re-validates and strips unearned provenance.
  Illustrative concept material labelled, never reproduced as data.
- **Accessibility:** keyboard path with visible focus, labelled rooms
  and forms, live-region outcomes, AA contrast, colour never the
  only signal.
- **Board:** `../concept-boards/public-safety.svg` (illustrative).
