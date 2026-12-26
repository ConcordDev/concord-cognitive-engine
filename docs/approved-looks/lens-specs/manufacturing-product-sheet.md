# Operations — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** make things and move them: build to a bill of materials, keep stock and lots straight, buy from suppliers, and ship to customers, with every status coming from a real event.

## 0. Intake

Lenses merged in: `manufacturing` (home), `supplychain`, `logistics`.

| Domain | Actions | Keep / merge / drop |
|---|---|---|
| manufacturing | 50 | Keep. Work orders, machines and OEE, SPC, work instructions, lots and genealogy, andon, NCR/CAPA, maintenance, inventory, travelers |
| supplychain | 34 | Keep purchase orders (the actions named `workOrder*` are really POs: rename in the UI), supplier scores, EOQ and reorder points, Holt forecast, multi-echelon safety stock, scenarios, spend |
| logistics | 70 | Keep shipments, carriers, rates, pickups, docks and appointments, fleet and hours-of-service, load board, proof of delivery, geofences, VRP routing, freight invoice audit, carrier scorecards |

**Main gaps:**
- No saved bill of materials and no MRP. `bomCost` only adds up what you pass in. Without BOMs, work orders, purchase orders and stock never connect.
- Shipment status is typed in by hand in both supplychain and logistics; nothing comes from a carrier event except tracking with a ShipEngine or EasyPost key.
- `logistics inventory-list` always returns empty and has no write, so the Warehouse tab is a dead end.
- `oee-status` labels hand-entered machines as "wired-feed". It must say "entered by hand".
- `demandForecast` returns one flat number for every period while the spec calls it a trend.
- The specs claim 88–95% parity and "live GPS/ELD"; the code has manual pings. The docs need the same honesty as the code.

Duplicates to settle: shipments (supplychain, logistics, retail), inventory (manufacturing, logistics stub, retail, accounting), purchase orders (supplychain, accounting, trades), maintenance (manufacturing, logistics), rate quotes (logistics, retail). Operations owns inventory, POs and shipments; The Stall and Accounting read from it.

Surfaces: **keep** `ShopFloorSuite`, `WorkOrderBoard`, `OEEDashboard`, `QualitySPC`, `SupplyChainPlanner`, `TmsWorkbenchPanel`, `VisibilityTower`; **merge** the twice-mounted `ShipmentsPanel` and `FleetVehiclesPanel`; **drop** the dead Warehouse tab until real inventory is behind it.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Small maker (furniture, food, apparel) | Katana, MRPeasy | Build an order | Customer order for 50 units | 50 units made, packed | Work order consumes BOM materials, finished stock goes up |
| Small maker | Katana | Never run out of a part | Stock falling | Part arrives before it runs out | Reorder point raises a PO; PO received adds stock |
| Quality lead | MES / QMS | Catch and fix a defect | Bad batch found | Root cause fixed, customer protected | NCR opened, lot genealogy shows affected orders, CAPA closed |
| Plant lead | OEE tools | See where time goes | Machines idle | More output per shift | Downtime logged by reason, OEE per machine |
| Shipper | ShipStation | Ship orders | 30 boxes to go out | Customers get their parcels | Rates compared with a carrier key, tracking from carrier events |
| Small fleet dispatcher | MercuryGate (light) | Plan routes and stay legal | 12 stops, 2 trucks | Deliveries done within hours-of-service | Route per truck, HOS check, proof of delivery |
| Buyer | Fishbowl purchasing | Pick and score suppliers | Two suppliers for one part | Better on-time rate | Supplier scorecard from received POs |

Real devices: a tablet or phone on the shop floor at 390–820 px (work orders, andon, NCR photos); laptop for planning.

Won't do yet: buy shipping labels or pay freight (money work); read machine or ELD data live until a device bridge exists (inputs say "entered by hand").

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Build · define | Saved bill of materials | Must | multi-level, quantities, scrap %, versions | none | **new** | BOM cost = sum of parts at current cost |
| Build · plan | MRP: what to make and buy | Must | from orders and stock, lead times | none | **new** (uses EOQ, reorder points) | shortage list matches a hand check |
| Build · run | Work orders and travelers | Must | steps, operators, consume materials | none | work order actions, `generateTraveler` | finishing a WO moves stock |
| Stock · track | Inventory with lots | Must | locations, lots, expiry, adjust with reason | none | manufacturing inventory, lots | one stock store used by all three |
| Stock · trace | Lot genealogy | Must | up and down stream | none | lot actions | recall view lists every shipped order of a lot |
| Buy · order | Purchase orders | Must | supplier, lines, partial receipts | none | supplychain PO actions | partial receipt leaves the rest open |
| Buy · score | Supplier scorecard | Expected | on time, quality, price | none | `supplierScore` | score from received POs |
| Quality · catch | NCR, CAPA, SPC | Must | disposition, root cause, control chart rules | none | NCR, SPC actions | out-of-control point flagged |
| Floor · see | OEE and downtime | Must | reasons, shift, source label | none | `oeeCalculate`, `logDowntime` | entered-by-hand shown as such |
| Ship · rate | Rate compare | Must | carrier, service, weight, dims | none | `rates-quote` (key) | with no key, "estimate, not a quote" |
| Ship · track | Tracking from carrier events | Must | timeline from the carrier | none | ShipEngine / EasyPost tracking | no manual "delivered" without a note |
| Ship · route | Routing and HOS | Expected | stops, vehicles, HOS check | OSRM, Nominatim | VRP, HOS actions | 10-stop limit stated |
| Ship · prove | Proof of delivery | Must | photo, signature, time | none | POD actions | POD attaches to the shipment |

## 3. Identity (pitch: three directions, owner picks)

**A. The Departure Board (recommended).** A split-flap board in a freight terminal: charcoal panel, white flap letters, one signal green.
- **Signature: the flap.** Every work order, PO and shipment is a row on the board. Its status flips letter by letter to the new value (BUILDING, RECEIVED, IN TRANSIT, DELIVERED) only when the server records the event. A hand-entered status flips with a small "by hand" tag; a carrier event flips without it.
- **Palette family:** charcoal, flap white, signal green as the only action colour, caution grey.
- **Type:** Archivo Narrow for rows, Archivo for controls, Space Mono for codes, quantities and times.

**B. The Loading Dock.** Dock doors, pallets, stencilled numbers. Signature: a dock door rolls down when the server marks a shipment loaded. Strong for shipping, thinner for the shop floor.

**C. The Andon.** The shop-floor andon tower of coloured lights. Signature: a station's light changes only from real andon and downtime events. Strong for makers, but traffic-light colours break the one-action-colour rule.

## 4. First ten minutes and defaults

First open: "Do you make things, ship things, or both?" Making leads to **Add a product and its parts**; shipping leads to **Add a shipment**. Carrier keys are asked for only when the user wants live rates or tracking, with plain words on what works without them.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| New product | name typed | with an empty BOM | Products | the BOM editor |
| New work order | "WO-<n> <product>" | quantity asked | Board, BUILDING | the work order |
| New shipment | "SH-<n>" | parcel by default | Board, BOOKED | the shipment, rates open |

Empty states: Board empty says "Add a product or a shipment and it shows up on the board." Tracking without a key says "Add a ShipEngine or EasyPost key to see carrier updates. Until then you can update status by hand."

## 5. Data, in and out, edges

Save: today all three keep data in server memory with a debounced save (only supplychain orgs are in SQL). Stock and lots need durable storage before a real business relies on them.

| In / out path | Round-trip test |
|---|---|
| Products and BOMs in from CSV | multi-level BOM imports |
| Stock count in from CSV | adjustments logged with reason |
| POs and packing slips out as PDF | open and print |
| Shipments in from a store order (The Stall) | order becomes a shipment once |

| Job | Edge case | Test or reason |
|---|---|---|
| Stock | negative stock from a late receipt | allowed with a warning, never silent |
| Lot | lot split across two shipments | genealogy shows both |
| Route | more than 10 stops on public OSRM | says so, no partial route |
| Tracking | carrier returns an unknown status | shown as the carrier wrote it |

## Build plan

1. Owner picks the identity.
2. Saved BOMs and one inventory store with lots (the base for everything else); move durable data to SQL.
3. Connect work orders, POs and stock; then MRP.
4. Honesty fixes: OEE source label, flat forecast, spec claims, dead Warehouse tab.
5. One shipments store; The Stall and Accounting read from it.
6. Builder walk on a tablet, then a role walk as a small maker from order to shipped.

Reuse: `ShopFloorSuite`, lot genealogy, NCR/CAPA, `SupplyChainPlanner`, `VisibilityTower`, VRP and HOS code, ShipEngine/EasyPost wiring.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
