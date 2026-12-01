# Lens dossier — Logistics

## 1. Purpose
A freight and fleet operations desk: vehicles, shipments,
tracking, warehouse stock, route optimization, compliance, a TMS
desk (carriers, rate quoting, pickups, docks, load board, POD,
EDI) and a real-time visibility tower. The lens labels its data
tier "Simulated" on load.

## 2. Layout map
Nine top-level views behind one tab strip (Fleet · Shipments ·
Tracker · Warehouse · Routes · Compliance · Map · TMS desk ·
Visibility), stat cards across the top (Total Shipments, In
Transit, On-Time Rate, Fleet Vehicles, Exceptions, Delivered
Today, Loads Available, Dock Locations) and a shared "New
shipment" floating button.
- **Fleet** — add-vehicle form (Truck #, type select, Make,
  Model, Year, Capacity lbs, Add vehicle), Search vehicles,
  status filter, sort.
- **Shipments** — list + add form (city-pair routes).
- **Tracker** — carrier picker (UPS/FedEx/USPS/DHL/Other);
  tracking numbers need a server integration the lens reports as
  not configured.
- **Warehouse** — SKU table (SKU/NAME, BIN, QTY, REORDER, DAYS).
- **Routes** — TSP route optimizer (start time, vehicle, origin,
  stops, final destination, Optimize route).
- **Compliance** — Fleet report, Maintenance alerts, Shipment
  compliance audit, Driver HOS check.
- **Map** — OpenStreetMap fleet map.
- **TMS desk** — nine sub-tabs: Shipments, Carriers (add form:
  Name/Code/SCAC + modes filter), Rate quoter (origin,
  destination, weight, service; Compare rates), Pickups, Dock
  appts, Fleet, Load board, POD, EDI events.
- **Visibility** — seven sub-tabs: GPS/ELD, Delay Risk, VRP
  Solver, Scorecard, Geofences, Freight Audit, Exceptions.

## 3. Data
Server domain `logistics`. Records are per-user: vehicles,
shipments, warehouse SKUs, TMS carriers (user-configured via
carriers-add — there are no built-in carriers), pickups, docks,
loads, PODs, invoices. The rate quoter compares only the caller's
configured carriers and refuses by name when none exist ("no
carriers configured (use carriers-add first)"). Fixture records
from earlier review passes (the PR5LG set) live on the review
account and surface across Activity, EDI and Visibility even
where the headline lists read empty.

## 4. Core actions
- Add a vehicle — WORKING (form validates and lists; the form's
  controls gained accessible names under FIX-logistics-011, in
  the slice-3 stack, awaiting deploy).
- Configure a carrier and compare rates — WORKING as built
  (carriers are user-configured; with none configured the quoter
  refuses honestly by name rather than inventing rates).
- Track a shipment — LIMITED by design (live tracking is not
  configured on this server; the lens says so in place).
- Optimize a route / run compliance checks — present as tools
  (not exercised end-to-end in this pass).
- Delete own TMS records — WORKING (docks, loads, pickups and
  invoices each carry named Delete controls).

## 5. Check specs
CS-logistics-fix-logistics-010 (390×844 strip/console) ·
CS-logistics-fix-logistics-011 (control names + contrast) ·
CS-logistics-fix-logistics-014 (quoter carrier list). Sibling
specs from earlier passes ride the sweep record.

## 6. Known gaps
- FIX-logistics-011's naming leg was real: the Fleet add-vehicle
  form's six controls were placeholder-only and the vehicle type
  select had no accessible name (fixed in the slice-3 stack,
  awaiting deploy + re-walk). Its contrast legs did NOT
  reproduce: stat numbers measure 6.0–18.6:1 and field text
  19.4:1 against the ticket's claimed ~1.0–1.4:1.
- At 390×844 the nine-view tab strip is clipped at rest but
  scrolls (scrollWidth 1022 vs clientWidth 356); there is no
  scroll affordance/hint — the same qualified form as the fleet's
  other clipped strips.
- FIX-logistics-007 and -013 are blank rows in the fix list (no
  title, repro or expected); NOTE dispositions on this
  whole-lens walk.
- Headline counts and fixture history disagree at rest on the
  review account: Shipments reads 0 while the fixture shipment's
  events fill Activity, EDI and the Visibility track — the
  stale-stat family seen in sibling lenses.
- Live carrier tracking is unconfigured server-side (the lens
  states this honestly in place).

## 7. Redesign notes
- Nine top-level views plus sixteen sub-tabs is a lot of
  navigation for one lens; the TMS desk and Visibility tower
  overlap in subject (shipments, carriers, tracking) with
  different vocabularies.
- The empty-carrier quoter error names the fix ("use
  carriers-add first") in macro language a user cannot act on
  from that surface — the Carriers tab is one click away but the
  error does not point there. No visual decisions recorded here —
  look and feel are the founder's.
