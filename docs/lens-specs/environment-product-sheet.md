# Earth — product sheet

Status: stages 0–5 drafted, split proposed, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** a field book for the places you work and play outdoors: pin a place, see its live conditions from the agencies that measure them, log what you found there, and carry the map where there is no signal.

## 0. Intake

Lenses merged in: `environment` (home), `geology`, `ocean`, `forestry`, `desert`, `mining`. Action counts are `registerLensAction` calls in `server/domains/<lens>.js` plus the `live_*` macros registered in shared files.

| Domain | Actions | Keep / merge / move / drop |
|---|---|---|
| environment (field part) | 9 + 2 live | Keep: field survey (Sites, Species, Sampling, Trails, Waste, Permits in `FieldOpsPanel`), `complianceCheck`, `populationTrend`, `trailCondition`, `diversionRate`, Superfund, USGS water, air quality, NOAA stations, GBIF |
| environment (carbon part) | 30 | **Move out** (proposal): the Watershed/Persefoni desk (`activities-*`, `emission-factors-*`, `suppliers-*`, `targets-*`, `projects-*`, `recs-*`, `offsets-*`, `inventory-report`, `scenario-model`, `audit-trail`). This is an office tool for a company's GHG inventory, not field work |
| geology | 30 + 1 live | Keep as the Geology kit: field log, strike/dip, photos with EXIF, Macrostrat map and units, quakes, collection, field trips |
| ocean | 25 + 1 live | Keep as the Coast kit: NOAA tides and water level, Open-Meteo marine, NDBC buoys, surf score, tide alerts, spot and session log, GPX export |
| forestry | 31 + 1 live | Keep as the Woods kit: stands, cruise, growth and yield, harvest, pests, replanting, fire watch. **Move** `carbon-credit-*` (4) out with the carbon desk |
| desert | 31 | Keep as the Backcountry kit: route planner, heat and UV alerts, resource points, survival kit, offline map. Its sightings and incidents fold into the shared field log |
| mining | 37 | **Move out** (proposal): mine planning and operations (Deswik, Micromine, MSHA). Different users, different day |

**Main finding:** the group is three products, not one.
- **Earth** (this sheet): field science and outdoor logbooks. A geologist at a road cut, a surfer at dawn, a forester cruising a stand, a field tech sampling a creek and a desert trip leader all do the same thing: pin a place, check its conditions, log a visit, export it. One flow, five kits, the same pattern as Trades.
- **Carbon** (proposed new app): environment's GHG desk plus forestry's credit records, with eco's `OrganizationESGPanel` joining later. Its user is a sustainability manager at a desk with utility bills and supplier emails (Watershed, Persefoni). It shares no screens with Earth.
- **Mine** (proposed own app): mining's sites, drill holes, block model, pit design and optimization, fleet, production schedule, MSHA lookup, compliance and reclamation. Its users are mine geologists, mine engineers and safety managers. If the owner wants fewer apps, Mine fits better as a room in Operations than in Earth. Drill holes and assays link to the Geology kit's samples rather than merging.

**Count change for `docs/SUPER_APPS_MERGE_MAP.md`:** Earth becomes 6 → 3 (Earth, Carbon, Mine). Apps on shelves go from 164 to 166 (167 if the Food split is also taken). If the owner keeps one app, Carbon and Mine become rooms that never show on the first screen, and the first screen leads with places.

`eco` stays out of this group (the merge-map code lists it under the knowledge group). It overlaps on air quality, weather, a biodiversity log and two carbon tools; note it, change nothing here.

**Fix before ship:**
- `geology.seismicRisk` (`geology.js:115-127`) is invented: risk is 0.8 within 5 degrees of San Francisco, 0.4 within 10 degrees of latitude 35, else 0.15, and missing coordinates default to San Francisco. Tokyo and Anchorage come out "low". `SeismicHazardPanel` shows it beside the real USGS lookup. Remove it; use `usgs-seismic-hazard` in the US and say in words that there is no lookup elsewhere.
- `ocean.waveAnalysis` (`ocean.js:27`) returns `navigationAdvisory: "Safe for navigation"` for any wave under 3 m. No ocean component says "not for navigation". Drop the verdict and add the line on every tide and marine view.
- Desert water planning (`desert.js:150-170`) is 0.2 L per km per person times a terrain factor. It ignores heat, hours and rest days, so a 10 km day plans 2 to 3.6 L per person, under the common desert floor of about 4 L (one gallon) per person per day. Plan by day and heat, show a floor and the source, and never plan less than the floor.
- `mining.reserve-report` (`mining.js:1018-1070`) labels its output "JORC 2012" or "NI 43-101" and splits tonnage into Measured/Indicated/Inferred and Proved/Probable from a fixed drill-spacing table, with a default $5,000/t price and 88% recovery. It must say it is not a code statement and that a Competent or Qualified Person signs any public report (`pit-optimize` already says this; `reserve-report` does not).
- `mining.msha-violations` returns ok with "no violations found" on HTTP 404 (`mining.js:79`). The base URL `https://datamine.msha.gov/api` could not be confirmed from the code (inference: MSHA publishes its mine data as downloadable files). If that host 404s, every mine reads as clean. A 404 must be an error until the endpoint is verified.
- `forestry.carbon-credit-verify` (`forestry.js:999-1012`) lets owners mark their own credit "verified" by typing any verifier name and mints a registry-styled serial (type "Verra" and it prints "VERRA-2026-…"). Serials must read "self-recorded, not a registry serial". `carbonSequestration` uses fixed 2.5/1.8/1.0 t per acre per year and a hardcoded $25/t value (`forestry.js:193-196`); label both as rough estimates with sources.
- `geology.mineralId` "identificationConfidence" is a count of which tests you filled in (25 + 20 + 20 + 20 + 15); it never names a mineral. Rename it "tests completed" or match against a mineral table.
- EJScreen: the macro now fails honestly, but `CarbonWorkbenchPanel.tsx:91` still mounts an EJScreen desk for a tool EPA discontinued in February 2025. Remove the tab.
- Two emissions stores in environment: the `FieldOpsPanel` "Emissions log" tab (`CarbonEntry` in the generic store) and the GHG desk (`activities-*`). They show different totals. One store, and it leaves with Carbon.
- Key-gated feeds: AIS needs `AISHUB_USERNAME` (absent in production, the dossier says) and NOAA CDO needs `NOAA_CDO_TOKEN`. Both fail in words; hide those rooms until configured. USGS legacy `waterservices.usgs.gov` (`environment.js:11`): check it still answers before ship (inference: USGS is moving to `api.waterdata.usgs.gov`).

Checked and fine: every domain takes the user from `ctx.actor`, not from request input, and anonymous writes are blocked by `guardAnonWrites`. The fake tab systems in geology, ocean, forestry, desert and mining were already removed in the capability-map passes.

Duplicates: six place records (environment Sites in the generic store, geology observations, ocean spots, forestry stands, desert resource points, mining sites); three wildlife logs (desert sightings, environment Species, GBIF mounted in both environment and forestry); two trip planners (geology `fieldtrip-*`, desert `route*`); two compliance logs (environment Permits, mining `compliance-*`); five separate Leaflet maps, with offline tiles only in desert (`lib/desert/tile-cache.ts`); a `feed` per lens.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Field geologist or student | Rockd, FieldMove Clino | Log an outcrop | Standing at a road cut | A mapped stop with measurements for the field report | Observation saved with GPS, photo EXIF, Macrostrat unit, strike/dip in the list |
| Rockhound | Mindat | Track a collection | A box of specimens | Knows what is still missing | Collection with found/missing, each tied to a locality |
| Surfer, diver or angler | Surfline, Windy | Decide to go and log it | Dawn, coffee | In the water at the right tide | Tide times with zone label, swell, buoy, surf score; session logged with conditions |
| Coastal boater | NOAA Tides & Currents | Know the next high tide | Planning a launch | Launches with water under the keel | Predictions match NOAA for the station, labelled GMT or local |
| Forester or woodlot owner | Plot Hound, FIA/iTree | Cruise a stand and plan a harvest | 40 acres, a prism | A timber estimate for the buyer | Cruise plots with BAF, summary with a confidence interval, growth projection |
| Environmental field tech | EQuIS, ArcGIS Field Maps | Sample a site against permit limits | A creek and a permit | A sampling record for the regulator | Samples logged, `complianceCheck` verdict per parameter, CSV out |
| Desert trip leader | CalTopo, Gaia GPS | Plan a safe route | Six people, three days | Everyone home with water to spare | Route with water per person per day above the floor, heat alert set, map cached offline |
| Landowner in fire country | Watch Duty | Watch fires near my land | Smoke on the horizon | Knows where the fire is | NIFC incidents and perimeters near a saved place, with the source time |

Real devices: a phone at 390 px outdoors (sun glare, gloves, wet hands, no signal, battery saving); a laptop at night for trip plans and reports.

Won't do: navigation ("Not for navigation. Use official charts and NWS marine forecasts" on every tide and marine view); engineering design values (USGS seismic numbers say "your engineer of record decides"); emergency help (every heat and fire view links to local emergency services, it never replaces them); regulator sign-off on sampling; issuing carbon credits. Buying RECs or offsets and any other payment waits on money work.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Place · pin | One place record | Must | name, kind (outcrop, spot, stand, site, waypoint), GPS, notes | none | **new** shared place over `observation-*`, `spot-*`, `stand-*`, `nodeSave`, FieldOps Site | a place made in one kit shows in all |
| Place · conditions | Live conditions card | Must | per kit, each with source and time | NOAA, NDBC, Open-Meteo, USGS, Macrostrat, NIFC | `noaa-tide-prediction`, `marine-forecast`, `ndbc-buoy`, `airnow-current`, `usgs-water-realtime`, `rock-units-here`, `nifc-fire-perimeters` | each reading shows its agency and time |
| Visit · log | Field log entry | Must | date, photos with EXIF, tags, conditions snapshot | none | `observation-log`, `session-log`, `activity-log`, `sightingSave` | entry made offline syncs once |
| Visit · photo | Geotagged photo | Must | EXIF GPS read, place suggested | none | `photo-attach` | photo lands on the right place |
| Geology · measure | Strike/dip | Must | compass, dip direction, mean strike | none | `measurement-*` | matches a hand compass reading |
| Geology · map | Bedrock unit here | Must | unit, age, lithology | Macrostrat | `geologic-map`, `rock-units-here` | unit matches Rockd at the same point |
| Geology · identify | Rock and mineral tests | Expected | hardness, streak, cleavage, SG | mineral table | `rockClassify`, `mineralId` (fixed) | quartz inputs name quartz |
| Coast · tides | Tide predictions and observed level | Must | station search, GMT or local label, datum | NOAA CO-OPS | `noaa-tide-prediction`, `noaa-water-level`, `noaa-stations` | matches NOAA's own table |
| Coast · go or not | Surf score and alerts | Must | swell, wind, tide, lead time | Open-Meteo, NDBC | `surf-score`, `tide-alert-*`, `tide-alerts-check` | alert fires at event minus lead |
| Woods · cruise | Cruise plots and summary | Must | prism BAF or fixed radius, CI | none | `cruise-plot-*`, `cruise-summary` | matches a worked cruise example |
| Woods · plan | Growth, harvest, replant, pests | Must | rotation, site index, removal % | none | `growth-projection`, `harvestPlan`, `replant-*`, `pest-*` | projection reaches culmination age |
| Fire · watch | Incidents and perimeters near my places | Must | radius, source time | NIFC WFIGS | `inciweb-active-fires` (WFIGS fallback), `nifc-fire-perimeters` | fire inside the radius lists first |
| Monitor · sample | Samples against permit limits | Must | parameter, limit, units | none | FieldOps Sampling, `complianceCheck` | over-limit value flags red in words |
| Monitor · survey | Species counts and trails | Expected | survey series, trail condition | GBIF | `populationTrend`, `trailCondition`, `live_gbif` | trend sign matches the counts |
| Backcountry · route | Route with water and food | Must | waypoints, team, days, heat | Open-Meteo | `routePreview` (fixed), `routeSave` | 3-day, 6-person plan is at least 72 L |
| Backcountry · heat | Heat and UV alerts | Must | tracked place, threshold | Open-Meteo | `trackedAdd`, `trackedAlerts`, `heatUvAlert` | alert shows when forecast crosses |
| Map · offline | Cached map for a place | Must | area, size cap | map tiles | `lib/desert/tile-cache.ts` for every kit | airplane mode still shows the area |
| Trip · plan | Stops in order | Expected | stops, notes, reorder | none | `fieldtrip-*` merged with `route*` | reorder keeps after reload |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and this PR's pitches: not The Star Chart (engraved night atlas), not The Situation Room (dark world ops map), not The Cork Wall (pushpins on cork), not The Notebook (graph-paper lab book), not The Job Box (safety yellow).

**A. The Flag Line (recommended).** A survey crew's world: a topographic quad spread on a tailgate, contour lines, survey stakes in the ground and fluorescent pink flagging tape tied wherever someone found something worth coming back to.
- **Signature: the flag tie.** When the server confirms a field record saved (an observation, a sample, a cruise plot, a session, a sighting), a strip of pink flagging tape knots onto that place's stake on the map. A place visited many times carries several knots. A record saved offline shows an untied strip that only knots when the server has it.
- **Palette family:** field-paper grey-white, contour sienna lines, lichen grey-green panels, slate ink; flagging-tape pink as the only action colour. Water and data colours stay inside the map as data, never as buttons.
- **Type:** Sofia Sans Condensed for place names (map-label narrow, fits a phone), Atkinson Hyperlegible for controls (made for legibility, which matters in sun glare), Spline Sans Mono for coordinates, depths and readings.
- **Kits:** each kit is a stake colour band (Geology, Coast, Woods, Monitoring, Backcountry); the pink stays the only colour you press.
- **Check at pitch:** pink against The Cork Wall's washi pink (a label there, not an action) and The Binder's works magenta; keep the pink fluorescent and only on actions. Contour paper against The Almanac's buff; keep ours greyer and cooler.

**B. The Core Tray.** Wooden drill-core boxes in rows: each place is a tray, each record a core segment slid into it. Signature: a segment drops into the tray when the server saves the record. Risk: it reads as geology and mining only, so a surfer or forester won't see themselves in it, and the shelf-of-items pattern sits near The Binder.

**C. The Ranger Station.** A white louvred weather screen, a barometer and a tide clock on the wall. Signature: an instrument needle moves only when a new reading arrives from the agency. Risk: it leads with live feeds and leaves the logbook thin, and an instrument wall sits near The Departure Board.

## 4. First ten minutes and defaults

First open: "What brings you outside?" with five tiles: Rocks and outcrops, Coast and tides, Woods and stands, Site monitoring, Desert and backcountry. The pick puts that kit first. Then: **Use my location** or **Drop a pin**, which makes the first place and loads its conditions card. Then three buttons: **Log a visit**, **Plan a trip**, **Save this area offline**.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| New place | "Place near <town>" from GPS | kind from the chosen kit | Map and Places | the place, conditions card open |
| Log a visit | "<place>, <date>" | kit's form (outcrop, session, plot, sample, sighting) | the place's log | the entry, photo button ready |
| Plan a trip | "Trip to <first stop>" | stops from saved places | Trips | the first stop |

Empty states: Places empty says "Drop a pin where you work and its live conditions show up here." A conditions card outside a feed's coverage says which agency covers only where ("NOAA tide stations are US coasts only"). A key-gated feed says it is not set up here, never shows a blank.

Selection rules: the open place stays open across kits; a visit started offline never loses its photos; every tide time names its base (GMT or station local), as the ocean dossier requires.

## 5. Data, in and out, edges

Save: a busy field season is 300 places, 2,000 visits and 5,000 photos. Photos upload in the background and retry; the entry says "photos waiting to upload" until the server has them. Live readings are fetched, shown with time, and saved only into a visit's snapshot when you log.

| In / out path | Round-trip test |
|---|---|
| GPX and KML in (Gaia, CalTopo) | 200 waypoints land as places with names |
| GPX out of sessions and routes (`session-export`) | opens in Gaia with times |
| Samples out as CSV for the lab or regulator | columns and units intact |
| Observations and photos out as a zip | EXIF GPS kept |
| Cruise summary out as PDF | totals match the screen |

| Job | Edge case | Test or reason |
|---|---|---|
| Log | no signal | entry saves on the phone, knots on sync |
| Conditions | nearest tide station is 80 km away | shows the distance, never pretends it is local |
| Conditions | point outside the US | USGS and NOAA say "US only"; Open-Meteo and Macrostrat still answer |
| Photo | EXIF has no GPS | asks for the place, never guesses |
| Route | rest day or heat over 35 °C | water rises, never drops below the floor |
| Feed | agency down | names the agency and the failure; siblings still show |
| Tides | daylight-saving change | times stay right in both bases |

## Build plan

1. Owner decides on the split (Earth, Carbon, Mine) and picks the identity.
2. Safety and honesty fixes first: `seismicRisk`, "Safe for navigation", desert water floor, `reserve-report` wording, `msha-violations` 404, credit serials, `mineralId` label, EJScreen tab, one emissions store.
3. One place and visit model over the six place records; wildlife logs into the visit log; GBIF mounted once.
4. Kits: Geology, Coast, Woods, Monitoring, Backcountry, each a drawer with its tools, sources and limits shown.
5. One map with the desert tile cache for every kit; one trip planner from `fieldtrip-*` and `route*`.
6. Redirect `/lenses/geology`, `ocean`, `forestry`, `desert` to `/lenses/environment?kit=<kit>`. Carbon and Mine get their own routes and sheets. No domain deleted.
7. Builder walk on a phone outdoors with no signal, then a role walk as a desert trip leader planning three days and a surfer logging a session.

Reuse: geology's 31 actions and `StructuralCompass`, `SamplePhotoCapture`, `GeologicMapPanel`; ocean's `NoaaTidesPanel`, `LiveMarinePanel`, `SpotLog`; forestry's `CruisePanel`, `GrowthProjectionPanel`, `StandPolygonPanel`, `FireIncidents`; desert's `ExpeditionPlanner`, `HeatUvAlerts`, `DesertOfflineMapView` and tile cache; environment's `FieldOpsPanel` forms, `ComplianceDiversionPanel`, `FieldMonitoringPanel`, `EnviroPanel`.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
