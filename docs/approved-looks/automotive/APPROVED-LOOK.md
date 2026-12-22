# Automotive — The Glovebox (draft, pending Ramaj approval)

Picked: A — The Glovebox, 2026-12-22 17:43 ET. Concept: `concept-glovebox.webp`
Identity source: automotive product sheet §3 (mind/pr3316 worktree).

## Layout
- Glovebox paperwork hero filling workspace except slim top bar + icon rail:
  dove-grey dashboard plastic, chrome latch, clear vinyl sleeve with
  registration/insurance, owner's manual, clipped thermal receipts, tyre
  gauge. Washer-fluid blue sole action colour. Distinct from Creator Studio
  (no amber, no creations grid, no profile editor).
- Rooms once in tab strip: Garage · Fuel & Charge · Service · Paperwork ·
  Money · Light on · VIN check.
- Left: household garage aggregate with search to narrow — petrol hatch, EV
  (charge %, kWh session, EV-friendly), diesel pickup; odometer, next
  service, insurance/registration expiry in words per vehicle.
- Signature: windshield service sticker, fresh sticker covering old,
  caption "A new sticker prints only when a service is recorded — nothing
  prints until the save is confirmed." Overdue only when server says passed.
- Centre below hero: Fuel & Charge log (fill-ups + EV charging, efficiency),
  Service timeline recorded services + next due, sole blue primary
  "Log a fill-up or charge".
- Right rail: Paperwork renewals with days left; Money this year by category
  labelled your own record (totals reconcile in render); Light on panel —
  warning in plain words, likely causes, "not a diagnosis", shops/appointment;
  VIN check field + summary.
- Honest: "Your own record — not a live link to the car", no prices/buy
  buttons, no maps (paperwork identity, not Glovebox Map).
- Ecosystem: Calendar service reminders · Atlas shops · Files on your
  computer · Wallet record.

## Render nits — do not reproduce
- Invented UK locale: plates, £ amounts, MOT, dates, "Alex M.", Maple Street
  household, brand logos/photos (VW/Tesla/Ford) — real data/locale/branding
  rules in build.
- EV charge 78% / range estimate reads as live telemetry, contradicting
  "not a live link" — charge only from logged sessions unless a real source
  is connected and labelled.
- Service timeline mileage out of order (44,120 mi entry dated before
  42,000 mi service; next due 43,000 below a recorded 44,120) — timeline
  must reconcile with odometer.
- Fuel log total litres disagree (rows sum 162.96 L, footer 162.0 L).
- VIN result shown while VIN field is empty; "last checked" unverified.
- "The Glovebox" identity label in rail; duplicate search fields; blue used
  for many links/chips diluting sole-action colour; green VIN tick beside
  sole blue; hero photo large — controls must dominate in build.
- All counts/dates/amounts illustrative, must come from server records.
Glovebox approved Ramaj 2026-12-22 17:43 ET.
