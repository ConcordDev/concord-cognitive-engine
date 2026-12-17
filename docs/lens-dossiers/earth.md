# Earth dossier

**Readiness tier: Not ready.** The map, which every Earth job needs, crashes the whole lens in Environment and Geology ("WebGL2 is required", and Try again doesn't recover). Three screens give made-up answers that look official: Geology tells a user "Seismic retrofit required", Mining turns defaults into a "JORC 2012" Proved/Probable reserve statement with a dollar value, and Forestry lets an owner verify their own carbon credit and get a registry-style serial number. Carbon numbers are also kept in two places that disagree (the GHG desk holds 2.17 t while the Emissions log says "No carbon tracking data yet").
**To reach Developing:** a map that falls back to a plain list or a static view when WebGL isn't available, instead of crashing. The seismic advice, the reserve statement and self-verified credits are removed or plainly labelled as practice figures. One carbon store. Plain words in place of the field-survey and DTU jargon. A place picked once (location or pin) instead of California defaults. Then a second walk.

Walked 2026-12-17 on concord-os.org as the Conclaude account, desktop 1440 px and phone width (500 px, the narrowest the test browser allows; the checklist asks for 390 px, so re-check there). Browser time zone was UTC. Plan tested against: `docs/lens-specs/environment-product-sheet.md` on PR 3288 (branch `claude/super-product-plans`), which proposes splitting Earth into **Earth**, **Carbon** and **Mine**. The site chrome that covers buttons (footer, install banner, music bar) is fixed in unmerged PR 3286. It shows in this walk but isn't counted below.

People walked:
1. **Ava, a student exploring maps and earth data** (Earth): check the air and water near her school in the Hudson Valley, log a creek as a class site, look at today's earthquakes and the hazard where she lives, see it all on a map.
2. **Marcus, a sustainability lead tracking his company's carbon** (Carbon): log the office's electricity, add a paper supplier, build a GHG inventory he could hand to a CDP or CSRD reviewer, and look at carbon credits.
3. **Rina, a mining and geology analyst reviewing a site** (Mine): add a copper pit, put it on the map, draft a resource and reserve statement, check the mine's MSHA record and log an environmental permit.

Ocean and Desert were read in code and the fix-ticket list but not walked in the browser in this pass. All test entries are made up and labelled TEST (list in section 9). Nothing was published, shared, invited, issued or sent.

**Where the walk points on the split.** It points toward three apps. Carbon already behaves like its own product: the GHG desk has 14 sub-tabs, its own green accent, its own reports (GHG Protocol, CDP, GRI, CSRD), and its counters leak into field screens ("No carbon tracking data" sits on the Sites tab). A sustainability lead never needs tides or rock IDs, and a student never needs Scope 3. Mine also stands apart: its own sites, fleet, MSHA and reclamation, a "Simulated" badge where the rest says Live, and a site record that shares nothing with Environment or Geology. What should stay together in Earth is the field side: Environment's Watch and Sites, Geology, Ocean, Desert and Forestry stands. Those share one need (a place, a map, a visit log) and today each keeps its own copy.

## 1. Identity

Earth is a field book for the places you work and play outdoors: pick a place once, see what the air, water, ground, sea and sky are doing there now, log what you saw, and keep it on one map that works offline. Carbon (if split) is the company's carbon ledger: activity in, factors applied, an inventory out that a reviewer can trace. Mine (if split) is a site file for an operating or prospective mine: sites on a map, drill holes, plans, fleet, safety and permits, honest about which numbers are estimates.

Recommended identity (from the plan, pitch A, "The Flag Line"): field-paper grey-white, contour sienna, lichen grey-green and slate ink, with fluorescent flagging-tape pink as the only action colour. Signature moment: saving a place or visit ties a "flag" on its map pin. Kits (Air & water, Rocks, Sea, Desert, Woods) show as coloured stake bands. Owner still picks between A Flag Line, B Core Tray and C Ranger Station, and decides the split (plan build step 1).

## 2. What "full product" means (build stages)

From the plan's jobs, in the order a user meets them:

1. **First run:** "What brings you outside?" with five kit tiles, then Use my location or Drop a pin. Every reading after that is for that place, remembered between visits. No California defaults.
2. **Now, here:** one card per kit for the chosen place: air quality with its reading time, nearest river gauge with its time, today's earthquakes nearby, tide and waves, heat and UV. Each card names its source and says when a key is needed.
3. **One place, many visits:** one place record (name, point or outline, kit) and one visit log (date, notes, photos, samples, sightings) shared by every kit, editable and deletable, with search and sort.
4. **One map:** a single map with a tile cache for offline use, places as flagged pins, layers per kit (quakes, gauges, stations, stands, trails), and a list fallback when WebGL is missing. One trip planner on top of it.
5. **Kits depth:** Rocks (field log with GPS and photos, mineral ID with honest confidence, strat column), Sea (tides, stations, spot log), Desert (water and heat planner with sourced figures), Woods (stands, cruise, growth, pests, replant, fire watch).
6. **Carbon (if split):** activity log with a full factor list and sources, market- and location-based Scope 2, supplier spend turned into a Scope 3 estimate, targets and scenarios, one store feeding the inventory, export JSON/CSV and a reviewer trail. Credits are tracked as bought or retired elsewhere, never issued or verified here.
7. **Mine (if split):** sites with location on a real map, drill holes and intervals, block estimates labelled as estimates, fleet and schedule, MSHA lookup, permits and reclamation. A reserve figure only with modifying factors entered by the user and a "not a Competent Person statement" line.
8. **In and out:** export places and visits (GeoJSON, CSV, GPX), import GPX/KML, carbon export, offline tile packs.
9. **Won't do (said in the app):** navigation, engineering design values, emergency alerts, regulator sign-off, issuing carbon credits, payments.

## 3. Walk findings

### Top 3 blockers

1. **The map crashes the lens.** Opening Map in Environment, or the map in Geology, throws "GPUInitializationError: WebGL2 is required" and the whole lens goes to its error screen. Try again doesn't recover; only a page reload does. `components/common/MapView.tsx:50` builds `new maplibregl.Map(...)` in a `useEffect` with no WebGL2 check and no try/catch, and about 25 lenses use it (Forestry stands, Desert offline map, Mining pit map, Ocean too). Every Earth job ends on a map, so this blocks all three people.
2. **Official-looking answers that are made up.** Geology's site analysis at the default San Francisco point returned "High, 100% adjusted risk" with "Seismic retrofit required / Foundation isolation recommended / Earthquake insurance essential" from a fixed soil table (`server/domains/geology.js:115-127`). Mining's "Generate statement" with the defaults applied a fixed 35/45/20 Measured/Indicated/Inferred split, mapped Measured straight to Proved and Indicated to Probable with no modifying factors or Competent Person, labelled it "JORC 2012", and showed "In-situ value $246,400,000" (really recoverable metal times price) (`mining.js:1018-1070`). Forestry's credit flow lets the owner type any verifier name, marks the credit "verified" and builds a serial like `VERRA-2026-XXXXXX` (`forestry.js:999-1012`). A student could repeat the seismic advice; a reviewer could mistake the other two for real.
3. **Carbon is kept in two places that disagree, inside a field app.** The GHG desk logged 2.17 t (12,000 kWh, New York) and its inventory showed it. The Emissions log tab in the same lens, titled "Carbon Tracker", said "No carbon tracking data yet, 0 Carbon Entries", with statuses meant for field sites (Critical, Remediation, Seasonal). A "No carbon tracking data" box also shows on the Sites tab. Marcus can't tell which number is real, and Ava sees carbon counters she has no use for. This is the strongest walk evidence for splitting Carbon out.

### Every issue

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| 1 | Environment > Map; Geology map | "WebGL2 is required" crashes the whole lens; Try again doesn't recover (`MapView.tsx:50`). | With WebGL off, the map area shows a list of places and a note "Map needs WebGL; showing a list"; the rest of the lens keeps working; test mocks a failing `maplibregl.Map`. |
| 2 | Geology > Seismic > Analyze | Fixed soil table gives "High, 100%" and retrofit, isolation and insurance advice (`geology.js:115-127`). | Advice lines removed; the result shows the live USGS design values with "for learning, not design" and a link to the source; test asserts no recommendation strings. |
| 3 | Mining > Mine Plan > Generate statement | Defaults give a fixed 35/45/20 split, Proved/Probable with no modifying factors, "JORC 2012" label, and "In-situ value" that is recoverable value (`mining.js:1018-1070`). | Statement needs user-entered categories and modifying factors; header says "Practice estimate, not a JORC or NI 43-101 statement"; value labelled "recoverable metal value at $X"; tests for missing inputs and labels. |
| 4 | Forestry > Carbon Credits | "Carbon-Credit Registry" with "Issue credit", $25/t default; owner self-verifies and gets a registry-style serial (`forestry.js:960-1030`). | No issue or verify; credits are logged as "bought" or "retired" with the external registry's own serial typed by the user; no generated serials; test that verify action is gone. |
| 5 | Environment > Emissions log vs GHG desk | Two stores: GHG desk 2.17 t, Emissions log 0 entries; field-site statuses on carbon rows. | One store; the Emissions log is removed or reads the GHG desk; test that an activity logged in one shows in the other. |
| 6 | Environment > Sites | "No carbon tracking data" box on the Sites tab. | Sites shows only site content. |
| 7 | Environment > Watch | Three air-quality loaders on one screen, all defaulting to ZIP 94110; caveat line shown twice. | One air card for the chosen place; caveat once. |
| 8 | Environment > Watch | All defaults are California (Superfund CA, gauge 11447650, NOAA 38.5,-122.8); the ZIP isn't remembered after reload. | First run asks for a place; all cards use it; reload keeps it; test the stored place. |
| 9 | Environment > Watch | AQI for 12601 (US AQI 31) and the USGS water reading show no reading time. | Each reading shows "as of <time>" in the user's zone. |
| 10 | Environment > Watch | Superfund list can't be sorted by distance and isn't on a map; NOAA station list includes stale stations. | Sort by distance from the place; stations show last data date and stale ones are hidden by default. |
| 11 | Environment > Watch | Buttons "Mint snapshot / Private DTU + obs + tags", "Publish report / Public community DTU + federation flag". | Plain words: "Save reading", "Share report"; no DTU or federation on screen. |
| 12 | Environment, Geology, Mining header | Header nav is "Lab workspace navigation" with Lab, Physics, Chem… Telecom. | Earth shows its kits, or no host tabs. |
| 13 | Environment > Watch | Live Feed empty ("No live feed items yet") until Pull feed. | Feed loads for the place, or the card is removed. |
| 14 | Environment > Sites | "Site Manager" chip goes Connecting, then Disconnected. | No socket chip, or it stays connected; no Disconnected on a healthy page. |
| 15 | Environment > Sites | Subtitle "EQuIS-style field survey desk". | Plain subtitle ("Your places and visits"). |
| 16 | Environment > Sites > New Site | Both "Title" and "Site Name"; no Use my location or pick on map. | One name field; location by GPS or map pin; test the saved point. |
| 17 | Environment > Sites | Blank fields show as "0 acres \| N/A"; expanded site shows no conditions and no map. | Blank fields hidden; expanded site shows the "now, here" cards and a small map. |
| 18 | Geology > Field Log | Location is free text with no GPS; Environment's test site doesn't appear (separate place records). | Field log picks from the shared places or GPS; one place record across kits. |
| 19 | Geology > Live Feed | Off-topic card "HYPER — RuneScape's Position on Gen AI". | Feed filtered to earth science sources; test that the feed query is kit-scoped. |
| 20 | Geology > Seismic | Two earthquake lists ("USGS · Earthquakes (24h)" and "Recent Earthquakes"). | One list with nearby filter and map layer. |
| 21 | Geology > Seismic | Header chip shows raw action names "geology.seismicRisk + usgs-seismic-hazard". | Chip removed or plain source name. |
| 22 | Environment > GHG desk | 14 sub-tabs; green accent that differs from the rest of the lens; Footprint empty state has no start button. | Desk grouped into 4-5 sections (Log, Suppliers, Targets, Inventory, Credits); empty Footprint offers "Log your first activity". |
| 23 | GHG desk > Activities | Electricity factors cover only US avg, CA, TX, NY; "New York" uses eGRID NYUP (upstate) at 0.181 kg/kWh (`environment.js:238`), wrong for NYC. | eGRID subregions chosen by ZIP or picked by name with year shown; NYC maps to NYCW; value checked against the current eGRID table; test for a NYC ZIP. |
| 24 | GHG desk > Inventory | Scope 2 location-based only; no market-based column. | Both columns, with RECs reducing market-based only; test. |
| 25 | GHG desk > Suppliers | Supplier spend ($50,000/yr) isn't turned into a Scope 3 estimate or counted in the inventory. | Spend-based Scope 3 estimate with its factor and source, labelled an estimate; inventory includes it. |
| 26 | GHG desk > Suppliers | "Mark invited" only records a flag ("contact them directly; Concord sends nothing"). | Kept honest as is; label the button "Mark as contacted". |
| 27 | GHG desk > EJScreen | EJScreen tab still mounted (`CarbonWorkbenchPanel.tsx:91`); EPA retired the tool. | Tab removed or replaced with a working source. |
| 28 | Mining header | Badge "Simulated… Not real data" while the user's own sites live here. | Badge reads Workspace for user data; simulated figures labelled where they appear. |
| 29 | Mining > Sites & Safety | Site form has no location; site row can't be opened or edited (FIX-mining-011). | Location on create; row opens to edit and delete with confirm. |
| 30 | Mining > Mine Plan | Statement isn't linked to a site or its drill holes. | Statement picks a site and uses its holes and intervals. |
| 31 | Mining > GIS Map | Not a map: a list row with coordinates; header said "0 sites" until geo-referenced; placeholders -23.45/119.7 look like real values. | Real map with pit outlines and collars; sites with a location count; placeholders read "Latitude" and "Longitude". |
| 32 | Mining > MSHA | Lookup of 0000000 shows "msha unreachable: fetch failed" (honest). In code, `msha-violations` turns a 404 into "no violations found" (`mining.js:79`). | 404 returns "mine not found"; the UI never shows a clean record for an unknown mine; test. |
| 33 | Mining > Environmental vs Environment > Permits | Two permit and compliance logs for the same kind of record. | One compliance log, scoped to a place. |
| 34 | Phone, 500 px, Environment | Six-tab lens bar plus the site's bottom bar; the sixth tab (Map) sits under the round help button; the ".dtu" button floats alone above the tab row. | At 390 px every lens tab is reachable and nothing covers it; export moves into the Export menu. |
| 35 | Environment, all tabs | 15 tabs with single-letter hotkeys; phone bar shows 6 of them. | Kits replace the tab list (plan step 4); phone bar shows the 4-5 kit or view choices. |

Passes worth keeping: the AQI lookup for a typed ZIP works and says it is modelled CAMS data, not EPA monitors. USGS "Earthquakes (24h)" loads live with 37 events and auto-refresh, so FIX-geology-004 looks fixed. The ASCE 7-22 lookup returned plausible live design values (SDC D, Sds 1.16). The GHG activity log previews tonnes as you type, and the inventory builder offers GHG Protocol, CDP, GRI and CSRD with JSON and CSV export. Supplier Add now works and the invite button tells the truth. Mining's MSHA lookup reports a failure instead of a clean record, geo-referencing a site works, and the Environmental tab is tied to the chosen site with reclamation and bond fields that make sense.

## 4. Visual direction

**One line:** a surveyor's field book: grey-white field paper, sienna contour lines, slate ink, and one fluorescent flagging-tape pink for the action, with a flag tied on every saved place.

- **Layout.** Earth: top bar with the chosen place (name, change), kit chips, and one pink "Log a visit". Main area is the map (60% on desktop) with a 400 px "Now, here" column of kit cards on the right; on phone the map is a 40% top band with cards below. Carbon: left rail with Log, Suppliers, Targets, Inventory, Credits; main area a ledger table with a running total bar on top. Mine: site list left (280 px), map or plan view centre, site detail right (380 px). Max content width 1440 px.
- **Type.** Place names and headings Sofia Sans Condensed 600 (page title 30/34, card title 18/22); controls and body Atkinson Hyperlegible 15/22 (phone 16/24); readings, coordinates and tonnes Spline Sans Mono 13/18 with tabular figures.
- **Colour.** Light: field paper `#F2F1EC`, surface `#FAFAF7`, slate ink `#2E3A40`, secondary `#66737A`, contour sienna `#B0643A` for lines and map contours, lichen `#8FA38A` for quiet fills, flagging pink `#FF3D8B` for the one action and focus only. Dark: paper `#141816`, surface `#1C2120`, raised `#252B29`, ink `#E6E8E3`, secondary `#A3ABA6`, sienna `#D08A5E`, lichen `#7E957A`, pink `#FF5C9E`. Kit stake bands: Air & water `#3F7FA8`, Rocks `#8A6A4F`, Sea `#2F8C8C`, Desert `#C9953F`, Woods `#4F7A45`. Readings use fixed AQI and hazard scales, never the action pink. AA contrast minimum.
- **Motion.** Flag tie on save: pin drops 120 ms, flag unfurls 180 ms, only after the server confirms. Cards fade in 150 ms as readings arrive, with the reading time shown. Reduced motion: state change only.
- **Phone width (390 px).** Map band with a "List" toggle; kit cards stack; "Log a visit" is a 56 px round pink button 16 px above the bottom bar, never under it; no second lens tab bar on top of the site bar.
- **Data viz.** Readings as a value plus a small 24-hour sparkline; earthquakes as circles sized by magnitude on the map and a time strip below; Carbon as a stacked bar by scope with location- and market-based side by side; Mine tonnages as a tonnage-grade curve, with estimates drawn hatched.
- **Visual-help repos.** I didn't open them in this pass; going by what each is for: struqapp/struq-design and MengTo/Skills fit the card, ledger and panel system for all three apps. cloudai-x/threejs-skills and Moh4696/open-3d-skills help Mine (3D pit shell, drill traces, block model) and optionally an Earth terrain view; keep 3D optional and off the critical path, since the walk browser has no WebGL2. sickn33/agentic-awesome-skills may help with the build workflow. All MIT.

## 5. Code map

Front end (`concord-frontend/`):
- Pages (lines): `app/lenses/environment/page.tsx` (165: 15 tabs watch, overview, sites, species, sampling, trails, waste, permits, diversion, trends, emissions log, GHG desk, resources, goals, map; single-letter hotkeys; MobileTabBar with 6), `geology/page.tsx` (166, uses MapView), `ocean/page.tsx` (181, uses MapView), `forestry/page.tsx` (104), `desert/page.tsx` (172), `mining/page.tsx` (92).
- Shared map: `components/common/MapView.tsx` (`new maplibregl.Map` at line 50, no WebGL check, about 25 users). Earth users: `environment/FieldOpsPanel.tsx`, `forestry/StandPolygonPanel.tsx`, `desert/DesertOfflineMapView.tsx`, `desert/ResourceNodeMap.tsx`, `desert/ExpeditionPlanner.tsx`, `desert/TerrainOverlay.tsx`, `mining/GisPitMap.tsx`. Offline tiles exist only in `lib/desert/tile-cache.ts`.
- `components/environment/` (25 files): `FieldOpsPanel.tsx` (3554, sites, species, sampling, trails, waste, permits, map), `CarbonWorkbenchPanel.tsx` (GHG desk sub-tabs, EJScreen at line 91), `CarbonFootprintDashboard.tsx` (309), `InventoryReportBuilder.tsx` (386), `ScenarioModeler.tsx` (372), `AuditTrailPanel.tsx` (267), `AirQualityActionStack.tsx` (411, "Mint snapshot" wording), `EnviroPanel.tsx` (275), `SuppliersPortal.tsx` (140).
- `components/geology/`: `FieldLog.tsx`, `EarthquakeList.tsx` and `UsgsQuakePanel.tsx` (the two quake lists), `SeismicHazardPanel.tsx`, `RockMineralIdPanel.tsx`, `StratigraphicColumnPanel.tsx`, `StructuralCompass.tsx`, `GeologicMapPanel.tsx`, `FieldTripPlanner.tsx`, `SpecimenCollection.tsx`, `SamplePhotoCapture.tsx`, `exif.ts`.
- `components/ocean/`: `LiveMarinePanel.tsx`, `NoaaStationExplorer.tsx`, `NoaaTidesPanel.tsx`, `TidePredictions.tsx`, `TidalSalinityPanel.tsx`, `TideActionStack.tsx`, `SpotLog.tsx`, `WaveEcosystemPanel.tsx`.
- `components/forestry/`: `StandManager.tsx`, `StandPolygonPanel.tsx`, `CruisePanel.tsx`, `GrowthProjectionPanel.tsx`, `PestPanel.tsx`, `ReplantingPanel.tsx`, `FireIncidents.tsx`, `CarbonCreditPanel.tsx`, `ForestryActionPanel.tsx`.
- `components/desert/`: `DesertOfflineMapView.tsx`, `ExpeditionPlanner.tsx`, `DesertFieldCalcPanel.tsx`, `DesertWeatherWatch.tsx`, `HeatUvAlerts.tsx`, `SolarCalculator.tsx`, `SurvivalKit.tsx`, `WildlifeSightingLog.tsx`, `IncidentReportPanel.tsx`, `ResourceNodeMap.tsx`, `TerrainOverlay.tsx`, `desertKeep.ts`.
- `components/mining/`: `MineSiteManager.tsx`, `GeologyWorkbench.tsx`, `MinePlanWorkbench.tsx`, `FleetManager.tsx`, `GisPitMap.tsx`, `MshaLookup.tsx`, `EnvironmentalCompliance.tsx`, `MiningActionPanel.tsx`.
- Badges: `lib/lenses/manifest.ts` (mining `dataTier` Simulated; environment Live workspace + open data). Host tabs: `components/common/HostLensNav.tsx` / `DestinationNav.tsx` (source of "Lab workspace navigation").

Server (`server/domains/`, lines):
- `environment.js` (1166): USGS legacy waterservices endpoint at line 11; emission factors around 230-245 (NYUP at 238); suppliers 330-372 (`suppliers-invite` 358 records only); GHG activity, inventory and the separate carbon-tracker store.
- `geology.js` (850): `seismicRisk` 115-127 (fixed soil table and advice strings); `mineralId` confidence equals tests filled in.
- `ocean.js` (813): `waveAnalysis` "Safe for navigation" at line 27; wave energy 4x too high (FIX-ocean-001).
- `forestry.js` (1079): `carbonSequestration` fixed rates and $25/t at 193-196; carbon-credit issue, verify, retire around 960-1030 (serial built at 999-1012).
- `desert.js` (1175): water at 0.2 L/km/person, 150-170.
- `mining.js` (1138): `msha-mine-lookup` 31, `msha-violations` 72 (404 means "no violations" at 79), pit optimiser disclosure 748 (good model), `reserve-report` 1018-1070.
- Keys: AIS and NOAA CDO need keys the lens doesn't explain.
- Tests: `concord-frontend/components/desert/__tests__`, `components/forestry/__tests__`, plus `server/tests/` files per domain (check `ls server/tests | grep -E "environment|geology|ocean|forestry|desert|mining"` before adding).

## 6. Open fix tickets (audit/fix-list/fix_tickets.jsonl) and which this dossier closes

61 tickets across the six lenses. Status as seen in this walk:
- **Looks fixed, verify and close:** FIX-geology-004 (USGS 24h feed now loads, 37 events); the supplier half of FIX-environment-002 (Supplier Add works; Projects Add not re-tested).
- **Seen again, still open:** FIX-environment-005 (GHG delete, not re-tested), FIX-geology-001 and -002 (observations can't be edited; delete without confirm), FIX-mining-008 (blank GIS coords; placeholders now look real), FIX-mining-009 (no search, filter or sort), FIX-mining-011 (no Edit for sites).
- **Not re-tested in the browser:** all ocean (001-009), forestry (001-010), desert (001-005), the rest of mining and geology, FIX-environment-003 and -007 (MIME, Lighthouse).

Which PR closes which (section 7 step numbers):
- Step 1 (honest words): new issues 11, 12, 15, 21, 26, 28.
- Step 2 (map fallback): new issue 1.
- Step 3 (made-up answers): new issues 2, 3, 4; plan items geology.seismicRisk, mining.reserve-report, forestry credit verify, forestry sequestration rates, ocean "Safe for navigation", desert water rate, geology.mineralId confidence, msha-violations 404 (issue 32).
- Step 4 (one carbon store): new issues 5, 6.
- Step 5 (place first): new issues 7, 8, 9, 10, 13.
- Step 6 (one place and visit model): new issues 16, 17, 18; FIX-geology-001, -002, FIX-ocean-002, -003, -004, FIX-forestry-001, -002, -004, -008, FIX-mining-002, -009, -011.
- Step 8 (one map): new issues 20, 31; FIX-mining-008, FIX-forestry-010.
- Step 9 (Carbon desk): new issues 22, 23, 24, 25, 27; FIX-environment-005.
- Step 10 (Mine): new issues 29, 30, 33; FIX-mining-007, -012.
- Step 11 (phone): new issues 34, 35; FIX-mining-005, -010.
- Step 12 (feeds): new issues 14, 19; FIX-ocean-009, FIX-forestry-005, FIX-forestry-009.

New from this walk: issues 1-35 above. Suggested ticket ids FIX-earth-101 to FIX-earth-135, in that order.

## 7. Build order for Sonnet (smallest first, each with tests)

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

0. **Owner decides the split** (Earth / Carbon / Mine) and the identity. Steps 1-8 are the same either way; 9 and 10 become separate apps if he says split.
1. **Honest words.** Remove DTU, federation and raw action names from Earth screens; plain subtitles; Earth shows its own kits instead of "Lab workspace navigation"; Mining badge reads Workspace for user data; "Mark invited" becomes "Mark as contacted". Tests: label snapshots; no `DTU`, `federation` or `geology.` strings on screen.
2. **Map fallback.** `MapView.tsx` checks WebGL2 before creating the map and catches init errors, rendering a list of the passed points and a one-line note; the lens error boundary isn't reached. Tests: mock `maplibregl.Map` to throw; Environment, Geology, Mining still render; points listed.
3. **Remove made-up answers.** seismicRisk advice strings gone (keep only the live USGS design values with "for learning, not design"); reserve-report needs user-entered categories and modifying factors and says "Practice estimate, not a JORC or NI 43-101 statement" (follow the pit optimiser's disclosure at `mining.js:748`); forestry verify and serial generation removed, credits logged as bought or retired with a user-typed external serial; ocean "Safe for navigation" removed; desert water rate sourced or labelled; mineralId confidence capped and explained; `msha-violations` 404 returns "mine not found". Tests: one per action.
4. **One carbon store.** Emissions log reads the GHG desk store (or is removed); carbon box removed from Sites. Tests: activity logged in the desk appears in every carbon view; Sites shows no carbon box.
5. **Place first.** First run asks "What brings you outside?" then location or pin; place stored per user; every Watch card uses it; reading times shown; one air card; Superfund sorted by distance; stale stations hidden. Tests: no 94110 or CA default after first run; reload keeps the place; reading time present.
6. **One place and visit model.** Shared place record (name, point or outline, kit) and visit log used by Environment Sites, Geology Field Log, Ocean Spot Log, Forestry stands, Desert, Mining sites; edit and delete with confirm; search and sort; migration of existing records. Tests: a place made in one kit shows in another; edit and delete; old records still load.
7. **Kits.** Replace the 15 tabs with kit chips (Air & water, Rocks, Sea, Desert, Woods); hotkeys only when focus isn't in a field; redirect `/lenses/geology` etc. to `/lenses/environment?kit=`. Tests: redirects; each kit shows its cards; hotkeys don't fire while typing.
8. **One map with a tile cache.** Move `lib/desert/tile-cache.ts` to the shared map; kit layers (quakes, gauges, stations, stands, pits); one trip planner. Tests: tiles served offline after caching; layers toggle; collars and pits render for Mine.
9. **Carbon desk (own app if split).** Group 14 sub-tabs into Log, Suppliers, Targets, Inventory, Credits; eGRID subregion by ZIP with year (NYC to NYCW, factor checked); market- and location-based Scope 2; spend-based Scope 3 from suppliers; EJScreen tab removed; GHG delete with confirm. Tests: NYC ZIP factor; RECs reduce market-based only; supplier spend appears in Scope 3.
10. **Mine (own app if split).** Location on site create; site row opens to edit; statement tied to a site's holes; one compliance log shared with Environment Permits; strip ratio and depth validation (FIX-mining-002, -007); skip link focus (FIX-mining-012). Tests: per fix.
11. **Phone layout.** At 390 px every lens tab reachable and none under the help button; one tab bar above the site bar; ".dtu" export into the Export menu. Tests: layout checks at 390, 1280, 1440, 1920 px.
12. **Feeds and keys.** Feeds scoped to earth sources; Site Manager socket chip fixed or removed; USGS moved off the legacy waterservices endpoint; AIS and NOAA CDO say when a key is needed; Forestry fire watch on a working source. Tests: off-topic items filtered; missing-key message shown.
13. **Identity pass.** Apply the chosen identity (Flag Line by default): colours, fonts, flag tie on save, kit stake bands. Tests: visual snapshots at 390 and 1440 px, light and dark.
14. **Builder walk, then outside re-walk** of all three people.

## 8. Finished-product checklist (from LENS_ASSEMBLY_LINE.md)

**Users**
- [ ] 2-4 roles, each with 3-6 jobs that end outside the app, approved by the owner (plan has them; split and approval pending)
- [ ] Every job done end to end by an outside tester on a fresh account (map, place memory and a trustworthy inventory block all three people)
- [ ] Real-device checks done by the owner, or named and scheduled (phone at 390 px in the field: GPS place, offline tiles)

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test (one place model, one map, market-based Scope 2, Scope 3 from spend missing)
- [ ] No feature graded only as "exists" (GIS Map is a list; Emissions log is an empty second store)
- [ ] What the app won't do is said in the app, with the reason (navigation, engineering values, credit issuing not said; seismic and reserve screens imply the opposite)

**First run**
- [ ] A new account opens on a starter or a guided empty state (opens on California defaults)
- [ ] Stock content ships for every shelf a new user can open
- [ ] Every "new" action has a sensible name, type and place (New Site has Title and Site Name, no location)
- [ ] Every empty state says why it's empty and what to do next (GHG Footprint has no start button)

**In and out**
- [ ] Every import the jobs need works (GPX/KML import not seen)
- [ ] Every way out round-trips (inventory JSON/CSV offered; places export not tested)
- [ ] Saved work from the old version still loads (needed for the place-model migration)

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss (saves worked; socket chip shows Disconnected)
- [ ] Edge list per job has tests (no WebGL, missing key, unknown mine ID, blank coordinates)
- [ ] Two accounts can't see or change each other's work (not tested)

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px (Map tab under the help button at 500 px)
- [ ] Shortcuts work whatever has focus (single-letter hotkeys across 15 tabs)
- [ ] What the user just made stays on screen after create (yes for sites and activities)
- [ ] The playbook's identity, honesty, kit and rubric gates pass (honesty fails: seismic advice, JORC statement, self-verified credits, Simulated badge)

## 9. Test data left in the Conclaude account

All private, labelled TEST, nothing published, shared or sent:
- Environment > Sites: **TEST Wappinger Creek class site** (Site Name "TEST Wappinger Creek", River, 41.6512,-73.9106, notes "TEST walk record, student field trip", Active).
- Environment > GHG desk > Activities: electricity, New York, 12,000 kWh on 2026-12-17, facility "TEST HQ office" (2.17 t).
- Environment > GHG desk > Suppliers: **TEST Paper Supplier**, test-supplier@example.invalid, $50,000/yr, not invited.
- Mining > Sites: **TEST Copper Ridge pit** (surface, copper, 250,000 t), geo-referenced to 33.40,-110.80.
- On screen only, probably not stored: a GHG inventory for "TEST Company", a reserve statement with the default inputs, an MSHA lookup of the placeholder ID 0000000 (failed to reach MSHA).
- Not created: no carbon credits issued or verified, no published reports, no snapshots minted, no DM alerts, no shares.
