# Operations dossier

**Readiness tier: Not ready.** The five records an operations user lives in (bill of materials, work order, stock, purchase order, shipment) don't connect: a work order completes without using stock, a received purchase order adds nothing to stock, and with one shipment saved the shipment list crashes the whole logistics page on a browser without WebGL2.
**To reach Developing:** build steps 1 to 7 below (map can't crash the page, every shop-floor write saved, honest labels, one stock store, saved BOM, work orders that use stock, receiving that adds stock), then a second walk where a maker can plan, buy, build and ship 50 stools and the numbers add up at every step.

Lens: **Operations** = Manufacturing (home, `/lenses/manufacturing`) + Supply Chain (`/lenses/supplychain`) + Logistics (`/lenses/logistics`). Batch 2 of the merge map (`docs/SUPER_APPS_MERGE_MAP.md:41`).
Walked: Dec 17, 2026, about 13:02 to 13:15 UTC, on concord-os.org as the test account Conclaude. Desktop at 1440 px wide; phone at 500 px wide (the narrowest the test browser allows, so the 390 px check is still owed). The test browser has no WebGL2, which matters for finding B3. Read and test only: nothing published, shared, sold or sent; no money.
Product plan: PR 3288, `docs/lens-specs/manufacturing-product-sheet.md` ("Operations — product sheet"). Frame: `LENS_ASSEMBLY_LINE.md`.
Site chrome (music bar, install banner covering floating buttons) is fixed in PR 3286, not merged yet. It shows up below where it hid a button, but it is not counted as this lens's blocker.

## 1. Identity

**Who it's for.** People who make and move physical goods in small numbers: a small manufacturer planning a production run, a warehouse lead receiving stock and shipping orders, a buyer placing purchase orders, a small fleet dispatcher.
**What it replaces.** Katana or MRPeasy (BOM, work orders, MRP), Fishbowl (stock and purchasing), ShipStation (shipping and tracking), and the spreadsheet most small shops really use.
**One-line pitch (plan's pick, A "The Departure Board").** Every work order, purchase order and shipment is a row on a split-flap board, and its status flips only when something real happens.
**Roles walked.**
1. Small maker planning 50 TEST oak stools (Manufacturing): cost a BOM, create and run a work order, put stock on it, register a lot and a machine.
2. Buyer and warehouse lead (Supply Chain, then Manufacturing stock): raise a purchase order for 200 oak legs, take it to received, check stock.
3. Warehouse lead shipping (Logistics): create a shipment against that PO, check warehouse stock, tracking and visibility.

## 2. What full product means

| Stage | Done means | Operations today |
|---|---|---|
| 0 Intake | Every action and panel listed | Done on the PR 3288 sheet: manufacturing 50 actions, supplychain 34, logistics 70 |
| 1 Users and jobs | 2 to 4 roles, 3 to 6 jobs each, owner approved | Six roles drafted on the sheet; not owner-approved |
| 2 Parity with depth | Musts built to depth with tests | Parts exist in isolation; the joins (BOM to WO to stock to PO to shipment) don't |
| 3 Identity | Owner picks one pitch | Three pitches; "The Departure Board" recommended |
| 4 First ten minutes | Starter or guided empty state | Empty boards; some empty states show raw action names |
| 5 Data in and out | Every import and export round-trips | JSON, CSV, .dtu only; no BOM CSV import, no PO or packing slip PDF |
| 6 Build | Mount, merge, restyle | Not started |
| 7 to 9 Walks | Builder walk, role walk, one re-walk | This dossier is the first role walk |
| 10 Ship | Record and follow-up issue | Not started |

**Full product, concretely (from the plan's Musts):**
1. One Operations app that opens on "Do you make things, ship things, or both?" and shows only what that answer needs.
2. Saved multi-level BOMs with scrap %, versions and cost roll-up; CSV import.
3. Work orders named `WO-<n> <product>` that pick a BOM, reserve its materials, consume them as production is recorded and add finished goods.
4. One stock store with lots, bins, reorder points and lot genealogy from raw lot to shipped unit.
5. Purchase orders with SKU lines, approval, partial receipts that add stock, a supplier scorecard, and a reorder suggestion when stock falls below the reorder point.
6. MRP: net requirements from open work orders and BOMs, suggested POs with lead times.
7. Quality: NCR, CAPA, SPC charts tied to a work order and lot.
8. OEE with a source label (entered by hand or from a machine feed).
9. Shipments named `SH-<n>` built from a PO (inbound) or from finished goods (outbound), with rate compare marked "estimate, not a quote" when no carrier key, tracking from carrier events, routing with the 10-stop limit stated, proof of delivery.

## 3. Walk findings

### Top 3 blockers

1. **Nothing connects: make, stock, buy and ship are four separate notebooks.** The BOM is a JSON paste box that saves nothing. Work order "TEST Oak stool" went to complete at 50/50 while TEST-OAK-LEG still showed 120 on hand, and no finished goods appeared. PO-1010 for 200 TEST-OAK-LEG went all the way to "received", and Manufacturing stock still read 120 on hand. Logistics Warehouse showed "0 SKUs". The shipment's "PO #" is free text. Supply Chain's Control Tower shipments and Logistics shipments are separate lists.
   - Check: save a BOM for "TEST Oak stool" (4 legs each); create WO for 50; release reserves 200 legs; record 50 produced, legs on hand drops by 200 and "TEST Oak stool" finished goods reads 50; receive PO for 200 legs, on hand rises by 200; Logistics Warehouse lists the same SKUs and numbers.
2. **Most shop-floor writes aren't saved to disk.** In `server/domains/manufacturing.js`, `saveMfg()` runs after only some writes (lines 344, 381, 422, 457, 473, 579, 597, 790, 1117, 1131). Work instructions, schedule jobs, lot register, andon, NCR, maintenance, inventory upsert and allocate, and the deletes from line 1136 on change memory but never save. A server restart loses them. (Read from code; a restart can't be tested from the browser. My work order did survive a page reload.)
   - Check: a server test creates one of each record, restarts the domain from the saved state, and finds every record.
3. **One saved shipment crashes the logistics page.** After creating shipment SHP-EXDPPE (Austin, TX to Boston, MA), the page showed "The logistics lens hit an error" with `GPUInitializationError: WebGL2 is required to display this map`. Opening Shipments or TMS desk crashes it again every time, so the shipment list can't be reached at all on that browser. `ShipmentsMap` calls `new maplibregl.Map` with no WebGL check and no error boundary. My test browser lacks WebGL2; so do some older phones, locked-down work PCs and remote desktops.
   - Check: with WebGL disabled, Shipments and TMS desk load, the list works, and the map area says "Map needs WebGL; list view below". A test renders `ShipmentsPanel` with a map constructor that throws.

### Every issue

**Blockers**

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| B1 | Manufacturing, Actions, Shop-floor bench | BOM is a JSON paste box; result $33.60 for TEST Oak stool was right but nothing saved; no scrap %, no versions, no levels | BOM table editor that saves, versions, scrap %, sub-assemblies; WO create picks it |
| B2 | Work Orders | Completing WO-MXRKOY8KYZAI0 at 50/50 used no stock and made no finished goods (see top 1) | Recording production consumes BOM components and adds finished goods; test |
| B3 | Supply Chain, PO workflow | PO-1010 (200 TEST-OAK-LEG) reached "received"; on hand stayed 120 (see top 1); no received-quantity input, so no partial receipt | "Receive" asks for quantity and lot, adds to on hand; partial receipts leave the PO open |
| B4 | Logistics, Shipments and TMS desk | Whole page crashes after one shipment exists, no WebGL2 (see top 3) | List works without WebGL; map degrades to a message |
| B5 | Server, manufacturing.js | Many writes never call `saveMfg()` (see top 2) | Restart test per record kind |
| B6 | Logistics, Warehouse | "0 SKUs", no way to add stock; `inventory-list` (logistics.js:763-777) always returns `[]` | Warehouse reads the one stock store, with add, count and move |
| B7 | Logistics, Tracker | Shipment row shows "→" with no cities: `ShipmentTracker.tsx:117` reads `s.from`/`s.to`, server stores `origin`/`destination` | Row shows "Austin, TX → Boston, MA"; test with a server-shaped record |
| B8 | Work Orders, WIP Inventory | Allocated 100 legs to a WO that was already complete; WO completed with zero allocation | Allocation refused on a closed WO; completion warns when materials are short |
| B9 | Workspace nav | Manufacturing and Supply Chain nav is labelled "Projects workspace navigation" and lists Projects, Consulting, Careers, HR, Services and a separate "Ops" lens; Logistics is missing everywhere; Logistics has no workspace nav | One Operations app with Make, Stock, Buy, Ship; `/lenses/ops` folded in or linked |

**Slows a pro**

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| S1 | All three headers | Manufacturing header says "Offline" or "CONNECTING", Logistics says "Disconnected", while the top bar says "Online" and saves work | One connection state, true; hide it when it adds nothing |
| S2 | Logistics | "Data tier: Simulated … Not real data." over the user's own fleet and shipments | No simulated banner on user-entered records |
| S3 | Supply Chain | Extra paragraph: "This lens carries both a simulation layer and the real lens dataset. Some tools default to the simulation…" | Drop it; label any simulated tool inside that tool |
| S4 | Supply Chain | "SAP-IBP parity" badge on the workbench | Remove parity claims from the UI |
| S5 | Work Orders | ID is random ("WO-MXRKOY8KYZAI0"); shipment is "SHP-EXDPPE"; PO is "PO-1010" | `WO-<n>`, `PO-<n>`, `SH-<n>` per account, sequential |
| S6 | Work Orders | Product is free text, not a product or BOM | Product picker with "new product" inline |
| S7 | Work Orders | Due date and priority not reset after create | Form clears fully, focus returns to Product |
| S8 | Empty states | Work Orders shows "(manufacturing.work-order-create)"; OEE shows "manufacturing.machine-register" and "iot-reading-ingest" | Plain words only |
| S9 | PO workflow | Empty state says "No work orders yet."; delete button is labelled "Delete work order" | "No purchase orders yet"; "Delete PO-1010" |
| S10 | PO workflow | Any click moves requisition to approved; no approver, no date per stage | Approval records who and when; stages show dates |
| S11 | WIP Inventory | "Below reorder: 1" (20 available, reorder 100) but nothing suggests a PO | "Order 80 from TEST Supplier" action that drafts a PO |
| S12 | Lot Traceability | Lot isn't linked to a SKU, PO or WO; parent lots typed by hand | Lot created on receipt, picked on WO, genealogy automatic |
| S13 | OEE Board | With no readings, Availability shows "0%" | "No data yet" until a reading exists; source label "entered by hand" |
| S14 | OEE Board | No downtime logging on the board | Log downtime with reason from the machine card |
| S15 | Shop-floor bench | Card says "unit cost + margin" but shows no margin; result renders below the fold | Show margin input and result, result in view |
| S16 | Visibility | "Real-time" GPS/ELD asks for raw latitude and longitude; shipment typed by ID | Pick a shipment from a list; geocode its cities; call it "entered by hand" unless a feed exists |
| S17 | Control Tower | "Book shipment" makes a record only; nothing is booked with a carrier | "Add shipment"; booking only where a carrier is connected |
| S18 | Shipments form | Weight and mode fields have no visible label and no accessible name | Labelled "Weight (lb)" and "Mode" |
| S19 | Shipments | Form opens below the fold; nothing scrolls it into view | Form opens in view or in a sheet, focus on Origin |
| S20 | Toasts | "insufficient stock: 120 available" toast hidden under the music bar (chrome, PR 3286) | Toast above any fixed bar |
| S21 | Floating buttons | "Open work orders", "Open control tower" and "New shipment" sit under the music bar; "New shipment" could not be clicked at 1440 px (chrome, PR 3286) | In-flow buttons in the page header, not floating |

**Polish**

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| P1 | WIP Inventory, Lot Traceability | Placeholders (RM-AL6061, LOT-A1024, 6061-T6 Aluminium) styled like filled values | Placeholder colour clearly lighter; or examples under the field |
| P2 | WIP Inventory | Disabled "Save item" looks enabled (full orange) | Disabled state visibly muted |
| P3 | OEE Board | Line and cycle time stay filled after register | Form clears |
| P4 | Console | Withheld errors logged during allocate and lot actions | No console errors on normal use |
| P5 | Phone, 500 px | Two tab bars (top row and bottom "Lens tabs") plus the site nav; bottom bar has no Actions; help button covers the "Tools" tab | One tab bar; nothing overlaps |
| P6 | Phone, 500 px | Work order search box squeezed to two letters wide | Search full width on its own row |
| P7 | Phone, 500 px | Workspace nav cut off behind share and export icons | Nav scrolls or folds into a menu |
| P8 | Shop Floor tiles | "Work Orders 1" while the board says "0 active" | Tile says "1 total, 0 active" |

**What worked:** an empty work order gives "Product is required." (ticket manufacturing-005 is fixed); allocating 200 against 120 on hand is refused with "insufficient stock: 120 available"; lots have genealogy, edit and delete; the work order survived a reload; PO numbers are sequential; PO search exists; negative shipment weight is refused with "Weight must be a number greater than 0."; shipments take line items and a delivery date; the Tracker honestly says "Live tracking isn't configured on this server"; search, status filter and sort exist on vehicles, shipments and work orders.

## 4. Visual direction

Go with the plan's **"The Departure Board"**: a freight-terminal board where every row is a work order, PO or shipment, and status changes only when something real happens.

- **Layout (desktop at 1280 px and wider):** left rail 220 px with four places, Make, Stock, Buy, Ship. Centre is the board: full-width rows 56 px tall, columns Code (120 px), Item (flex), Qty (96 px, right-aligned), Status (160 px, the flap), Next step (200 px). Right drawer 400 px opens on row click with the record, its links (BOM, lots, PO, shipment) and history. Page actions ("New work order", "Receive", "New shipment") sit in the page header, never floating.
- **Type:** Archivo Narrow 600 for row text, 16 px / 1.3, tabular numbers. Archivo 500 for controls at 14 px. Space Mono 13 px for codes, quantities and times. Status flaps in Archivo Narrow 700, 14 px, uppercase, letter spacing 0.06 em.
- **Colour:** charcoal panel `#15171A`, row `#1C1F23`, row divider `#2A2E33`; flap white `#F2F1EC`; caution grey `#8B9098` for secondary text and the "by hand" tag (outline, 11 px); signal green `#2FBF71` is the only action colour (buttons, links, focus ring). Exception red `#E5484D` only for a real exception (short stock, late PO, failed delivery), never decoration. Light theme: paper `#F5F4F0`, ink `#16181B`, same green. Drop teal, orange and the tier banners on user records.
- **Motion:** a status flips letter by letter, 30 ms per letter, 240 ms cap, only when the server confirms an event; a hand-entered status flips with the "by hand" tag. Drawer slides 160 ms. Reduced motion: cross-fade 120 ms, no flip.
- **Phone (390 px target; walked at 500 px):** one board column; each row two lines (code and status on top, item and qty below); row tap opens a bottom sheet; one bottom bar with Make, Stock, Buy, Ship; header shows place name and one primary action; barcode-friendly large inputs (48 px) for receiving and counting on a tablet.
- **Maps:** only where a route matters, behind a WebGL check, with a list fallback; never block the page.

**Visual-help repos:** MengTo/Skills helps most: `no-ai-design-slop` and `audit-ai-design-slop` to keep the board plain, and its typography-first prompting for the Archivo pairing and dense tables. struqapp/struq-design helps a little: its single design-token block fits the charcoal, flap white, green and grey tokens. sickn33/agentic-awesome-skills: use a general accessibility or data-table skill if one fits; not checked closely. Moh4696/open-3d-skills and cloudai-x/threejs-skills don't fit; a 3D floor view is not on the plan and would add the same WebGL risk as the map.

## 5. Code map

Repo ConcordDev/concord-cognitive-engine, read at the PR 3288 head on Dec 17. No code changed.

**Routes and pages**
- `concord-frontend/app/lenses/manufacturing/page.tsx` (270 lines): tabs Shop Floor, OEE Board, Work Orders, Quality/SPC, Tools, Actions, Community. Lines 233-248 mount `ShopFloorSuite`, `OEEDashboard`, `WorkOrderBoard`, `QualitySPC`, `ShopFloorToolsPanel`, `ManufacturingActionPanel`, `ManufacturingFeed`.
- `concord-frontend/app/lenses/supplychain/page.tsx` (127 lines): `SupplyChainOverview`, `SupplyChainPlanner`, `SupplyChainActionPanel`, `OrgCollabPanel`, `SupplyChainFeed`.
- `concord-frontend/app/lenses/logistics/page.tsx` (158 lines): tabs Fleet, Shipments, Tracker, Warehouse, Routes, Compliance, Map, TMS desk, Visibility.

**Components**
- `components/manufacturing/`: `ShopFloorSuite.tsx` (1290; WIP Inventory, Lot Traceability, Work Instructions, Machine/IoT, Gantt, Andon, NCR/CAPA, Maintenance), `OEEDashboard.tsx` (247), `WorkOrderBoard.tsx` (347), `QualitySPC.tsx` (275), `ShopFloorToolsPanel.tsx` (377), `ManufacturingActionPanel.tsx` (286; BOM JSON box at :83-94).
- `components/supplychain/`: `SupplyChainOverview.tsx` (253), `SupplyChainPlanner.tsx` (1087; PO workflow, shipment tracking; imports logistics `ShipmentsPanel`), `SupplyChainActionPanel.tsx` (390), `OrgCollabPanel.tsx` (569).
- `components/logistics/`: `ShipmentsPanel.tsx` (mounts `ShipmentsMap` at :146 unconditionally), `ShipmentsMap.tsx` (MapLibre; `new maplibregl.Map` at :86 with no WebGL guard), `ShipmentTracker.tsx` (`from`/`to` at :13-14 and :117), `TmsWorkbenchPanel.tsx` (58; mounts Carriers, DeliveryProof, DockAppointments, LoadBoard, Pickups, RateQuoter, ShipmentEventsTimeline, FleetVehicles, Shipments), `VisibilityPanel.tsx` wrapping `VisibilityTower.tsx` (1219). Unmounted: `TmsShell.tsx` (208). Shared `components/common/MapView.tsx` uses MapLibre too; check it for the same crash.
- No BOM component exists anywhere.

**Server**
- `server/domains/manufacturing.js` (1315): `bomCost` (:16-31) stateless; `oeeCalculate` (:33-55) defaults planned time to 480; "wired-feed" source label at :104, :121, :179, :632 and in inventory-status; `work-order-update` (:386-425) moves no stock; inventory actions :1039-1105; `saveMfg()` only at :344, :381, :422, :457, :473, :579, :597, :790, :1117, :1131.
- `server/domains/supplychain.js` (1187): `demandForecast` (:18) simple exponential smoothing, alpha 0.3, same value for +1/+2/+3 periods; POs live in `workOrderCreate`/`workOrderAdvance` (:855-903), "received" sets `receivedQty` only; no inventory store; `shipmentCheckpoint` (:275) manual; SQL only for org grants and join requests (:84-175).
- `server/domains/logistics.js` (2345): `inventory-list` (:763-777) returns `[]`; `shipments-create` (:824) stores `origin`/`destination`, clamps weight at 0; `shipments-set-status` (:952-971) manual; `shipment-track` (:567) needs `SHIPENGINE_API_KEY` or `EASYPOST_API_KEY` and doesn't update the saved shipment.
- No domain writes to another domain's data.

**Registry and labels**
- `concord-frontend/lib/lenses/manifest.ts`: logistics :1680 (`SIM_GRADE_A`, exports json/csv/pdf/edi), manufacturing :1857 (`REAL_FREE`, json/csv/pdf/xlsx), supplychain :4327 (`REAL_FREE`, json/csv/pdf). Manifest actions with no server handler: logistics `etaCalculate`, `loadOptimize`, `complianceReport`, `warehouseSlotting`; manufacturing `defectTrend`, `maintenancePredict`, `batchTrace`, `capacityPlan`.
- `concord-frontend/lib/lenses/lens-status.ts:894` merges supplychain into logistics; the merge map says all three go into Operations with manufacturing as home. Fix it.
- Also: `lib/lens-registry.ts` :1748, :1832, :2444; `lib/lenses/lens-merge-map.ts` :309, :372; `lib/lenses/productization-roadmap.ts:1749` ("Work order + BOM CRUD"); `server/lib/lens-manifest.js` :163-164; `server/lib/integration-registry.js` :334-337.

**Tests today**
- Server: `manufacturing-build-slices`, `manufacturing-domain-parity`, `manufacturing-floor-writes`, `manufacturing-gantt-persist-011`, `manufacturing-lens-macros`, `manufacturing-newset-escape`; `supplychain-build-slices`, `-domain-parity`, `-lens-macros`, `-lens-tools-size`, `-org-collab`, `-overview-zinc`, `-scenario-delete-feedback-001`, `-touch-targets-005`; `logistics-006-shipment-date`, `-domain-parity`, `-ontime-date-lgf1`, `-route-cap`, `-shipment-form-validation`, `-shipment-items-008`, `-tracking-config`, `medium-logistics-records`.
- Frontend: manufacturing `field-names-013`, `mobile-layout`, `wip-name-011`; supplychain `a11y-bundle`, `build-slices`, `depth-badge`, `lens-states`, `org-collab-panel`, `search-007`; logistics `caption-contrast-011`, `header-refresh-013`, `pod-selector-007`, `rates-honesty`, `shipment-items-008`; components/manufacturing `floor-boards`, `build-slices`, `work-order-filter`.
- Missing: restart persistence for every manufacturing write, WO consumes stock, PO receipt adds stock, map without WebGL, tracker field names.

## 6. Open fix tickets

From `audit/fix-list/fix_tickets.jsonl` (latest status per ticket).

| Ticket | Status | What | This plan |
|---|---|---|---|
| manufacturing-005 | open | blank WO saved, no validation | Verified fixed live ("Product is required."); close |
| manufacturing-006 | open | no search, filter or edit on WOs | Search and filters exist; edit of product/qty still missing; step 6 |
| manufacturing-009 | open | SPC/IoT no delete, CPK 0.00 | Not walked; step 3 (honest "no data") |
| manufacturing-010 | open | HTTP 400s | Console errors still seen (P4); step 3 |
| manufacturing-011 | open | Gantt start drift, Mark done | Not walked; Gantt writes not saved (step 2) |
| manufacturing-013 | open | a11y and CSP | Partly S18, P5; step 11 |
| manufacturing-001 to 004, 007, 008, 012 | fixed, pending verify | various | 007/008 not walked; recheck in the second walk |
| supplychain-003 | open | junk and negative input | Not retested on PO form; step 7 |
| supplychain-005 | open | contrast, touch targets | Step 11 |
| supplychain-007 | open | no search | PO and shipment search exist; close |
| supplychain-001, 002, 004, 006 | fixed, pending verify | various | Recheck in the second walk |
| logistics-002 | open | deletes | Not reachable (Shipments crashes, B4); step 1 then verify |
| logistics-003 | open | edit and rename | Same as above |
| logistics-004 | open | stale tiles, null% | On-Time shows "—" (fine); step 3 |
| logistics-005 | open | exceptions and GPS "shipment not found" | Visibility asks for raw IDs and lat/lng (S16); step 9 |
| logistics-006 | open | silent validation | Weight error now shown; close after a check of other fields |
| logistics-007 | open | export omits records | Not retested |
| logistics-008 | open | New shipment opens no form | Floating button unclickable under music bar (S21, PR 3286); the Shipments "Add" works; close once PR 3286 merges |
| logistics-009 | open | no search, empty warehouse | Search exists; warehouse still empty (B6); step 4 |
| logistics-012 | open | no tracking key | Honest message shown; close; real tracking is step 9 |
| logistics-013 | open | negative weight, no prices | Negative weight refused; prices not retested; step 12 |
| logistics-014 | open | stale test carriers | Not walked |
| logistics-001, 010, 011 | fixed, pending verify | various | Recheck in the second walk |

## 7. Build order for Sonnet

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

Smallest first. Each ships with the tests named.

1. **Maps can't crash a page; tracker shows cities.** Check WebGL2 before `new maplibregl.Map` in `ShipmentsMap.tsx` (and `components/common/MapView.tsx`), wrap the map in its own error boundary, show "Map needs WebGL; list view below". Read `origin`/`destination` in `ShipmentTracker.tsx`. Test: render `ShipmentsPanel` with a throwing map constructor and one shipment, list visible; tracker row shows both cities.
2. **Save every shop-floor write.** Call `saveMfg()` after every write in `manufacturing.js` (work instructions, schedule jobs, lots, andon, NCR, maintenance, inventory upsert and allocate, all deletes). Test: one restart-persistence test per record kind.
3. **Honest labels.** One connection state; no "Simulated" banner on Logistics user records (manifest tier); drop the Supply Chain simulation paragraph and "SAP-IBP parity"; "wired-feed" becomes "entered by hand" unless a feed exists; OEE "No data yet" instead of 0%; plain empty states (no action names); PO empty state and delete label; margin on the bench card; fix `lens-status.ts:894`; remove or build the 8 manifest actions with no handler. Test: snapshot tests of each empty state; manifest-handler parity test.
4. **One stock store.** Manufacturing inventory becomes the single store; logistics `inventory-list` and the Warehouse tab read and write it (add, count, move, bins); lots link to a SKU. Test: item added in Manufacturing appears in Warehouse and back.
5. **Saved BOMs.** `bom-save`, `bom-list`, `bom-get` with versions, scrap %, sub-assemblies and cost roll-up; a BOM table editor replaces the JSON box; CSV import. Test: two-level BOM rolls up cost with scrap; version 2 keeps version 1 readable.
6. **Work orders that use stock.** WO picks a product and BOM; release reserves components; recording production consumes them and adds finished goods; no allocation to a closed WO; warn when short; `WO-<n>` numbering; edit product and qty while queued. Test: the 50-stool scenario from blocker 1.
7. **Receiving that adds stock.** PO lines reference SKUs; approval records who and when; "Receive" takes quantity and lot, supports partial receipts, adds to on hand; reorder suggestion drafts a PO; input validation (supplychain-003). Test: receive 120 of 200, PO stays open, on hand +120, lot created.
8. **One shipments store.** Supply Chain Control Tower and Logistics share one store; a shipment can be made from a PO (inbound, receipt on delivery) or from finished goods (outbound, stock leaves on ship); `SH-<n>` numbering; PO picker instead of free text. Test: outbound shipment of 50 stools drops finished goods by 50.
9. **Status from real events.** With a carrier key, `shipment-track` updates the saved shipment; hand-entered status carries a "by hand" flag the UI shows; Visibility picks a shipment from a list and geocodes its cities. Test: mocked carrier event moves status; manual change sets the flag.
10. **MRP.** Net requirements from open WOs, BOMs, on hand and open POs; suggested POs with lead times; replace the flat `demandForecast` with one that varies by period or say it's a flat average. Test: known scenario gives known suggestions.
11. **The Departure Board restyle and one app.** Tokens and type from section 4; one Operations app with Make, Stock, Buy, Ship; board rows with flap status; drawer; phone layout with one tab bar; "Do you make things, ship things, or both?" start; page-header actions instead of floating buttons (pairs with PR 3286). Test: visual snapshots at 390, 1280, 1440, 1920; nothing overlaps.
12. **Shipping depth.** Rate compare marked "estimate, not a quote" without a key; route stop limit (10 on OSRM) said in the UI; proof of delivery; packing slip and PO PDFs. Test: PDF snapshot; 11-stop route shows the limit.

## 8. Finished-product checklist

From `LENS_ASSEMBLY_LINE.md`. Ticked only where true today.

**Users**
- [ ] 2 to 4 roles, each with 3 to 6 jobs that end outside the app, approved by the owner
- [ ] Every job done end to end by an outside tester on a fresh account (this walk: maker blocked at BOM and stock, buyer blocked at receipt, shipper blocked by the crash)
- [ ] Real-device checks done by the owner, or named and scheduled

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test
- [ ] No feature graded only as "exists"
- [ ] What the app won't do is said in the app, with the reason (the Tracker does this; the rest doesn't)

**First run**
- [ ] A new account opens on a starter or a guided empty state
- [ ] Stock content ships for every shelf a new user can open
- [ ] Every "new" action has a sensible name, type and place (random WO and SH codes)
- [ ] Every empty state says why it's empty and what to do next

**In and out**
- [ ] Every import the jobs need works (no BOM CSV, no stock count CSV)
- [ ] Every way out round-trips (no PO or packing slip PDF)
- [x] Saved work from the old version still loads (work order reloaded)

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss (many writes not saved, B5)
- [ ] Edge list per job has tests
- [ ] Two accounts can't see or change each other's work (not tested; one account)

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px
- [ ] Shortcuts work whatever has focus (not tested)
- [x] What the user just made stays on screen after create (WO, PO, lot, machine, stock item all stayed)
- [ ] The playbook's identity, honesty, kit and rubric gates pass

**Record**
- [ ] Parity claim cites the role walk
- [ ] Leftover polish in one approved follow-up issue
- [ ] Lessons added to this doc or the template

## 9. Test data left in Conclaude

All private; nothing shared, published or sent. All names start with TEST except the codes the app generated.
- Work order **WO-MXRKOY8KYZAI0 "TEST Oak stool"**, 50, high priority, complete 50/50.
- Stock item **TEST-OAK-LEG "TEST Oak leg"**, raw material, 120 on hand, reorder 100, $3.50, 100 allocated to that work order.
- Lot **TEST-LOT-OAK-01** ("TEST Oak leg stock", 120, supplier "TEST Supplier").
- Machine **TEST-SAW-1 "TEST Bandsaw"**, line "TEST Line A", ideal cycle 2.
- Purchase order **PO-1010**, TEST-OAK-LEG x200 at $3.50 from "TEST Supplier", category "TEST raw", stage received.
- Shipment **SHP-EXDPPE**, Austin, TX to Boston, MA, parcel, 40 lb, PO # "PO-1010", consignee "TEST Consignee", label created. Note: opening Shipments or TMS desk on a browser without WebGL2 crashes while this shipment exists; delete it only after build step 1, or from a browser with WebGL.
- The BOM calculation saved nothing.
