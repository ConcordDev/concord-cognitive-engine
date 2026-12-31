# Defense — Military Operations & Readiness

- **Archetype:** Battalion Staff Board & Readiness Record (new — a
  dispatch board, night watch log or kneeboard chart would distort
  this work: the hero is an olive/charcoal staff board whose chain
  of command, readiness pillars and phase chevrons derive only from
  unit/personnel/equipment/training/logistics records, and a unit
  phase changes only through the sole amber Confirm update)
- **Component:** `concord-frontend/components/defense/BattalionBoard.tsx`
- **Purpose:** A small unit staff, school program or planning group
  records units, personnel, equipment, training, orders, supply,
  comms, mission tasks and watchlist items; sees readiness derived
  only from those records with every basis printed; confirms phase
  and status changes as records; plots recorded positions
  schematically; and reads sourced public DoD award data. It
  commands nobody, transmits nothing, assesses no intelligence,
  tracks no live position and holds no classified information —
  that boundary stands above every room.
- **Palette (identity colours, tokens `--cn-defense-c1…c6`):** `#171A12`, `#ECE5D3`, `#22261A`, `#A8A37E`, `#D99A26`, `#991B1B`
  Charcoal-olive ground, sand ink, staff-board cards, muted olive
  rules/bars; signal amber is the sole primary action colour
  ("Confirm update"); red only for delete consequences; status in
  words, never coloured dots or classification markings.
- **Rooms (once):** Dashboard · Units · Personnel · Equipment ·
  Training · Orders · Logistics · Intelligence · Contracts.
- **Layout:** Dashboard spread — chain of command + personnel
  strength left, readiness pillars + selected unit phase chevrons +
  training next centre, orders/equipment/logistics/comms/watchlist
  right; schematic recorded-coordinate map in Intelligence; 390 px
  single column, rooms once, no horizontal scroll.
- **Signature:** "A unit's status changes only when an update is
  confirmed — nothing changes on a guess."
- **States:** honest empty board (no invented battalion, commander,
  dates, order numbers or contracts); signed-out visitors see no
  per-user records; refusals inline in plain words and change
  nothing; deletes arm first; unavailable USAspending named plainly;
  reload failure keeps the last board under a may-be-stale banner
  with retry; invalid stored records excluded and counted.
- **Honesty:** counts reconcile on one basis (availability sums to
  roster; equipment status sums to fleet; positioned + unmapped =
  totals); pillars are personnel available/all, equipment
  operational-deployed/in-service, training complete/non-cancelled,
  logistics delivered/(delivered+open), overall the unweighted mean
  of rated pillars only with missing pillars named; fill only where
  authorized is stated; readiness blank is not recorded, never 100;
  contracts only from live USAspending with source/fetch/window and
  page-sum basis; Calendar training transfer is the counted
  ecosystem connection (populated, verified, deduped, boundary in
  event text), Atlas/Calendar link-only beyond it, Messages named
  not wired; import re-validates and strips unearned provenance.
  Illustrative concept material labelled, never reproduced as data.
- **Accessibility:** keyboard path with visible focus, labelled rooms
  and forms, live-region outcomes, AA contrast, colour never the
  only signal.
- **Board:** `../concept-boards/defense.svg` (illustrative).
