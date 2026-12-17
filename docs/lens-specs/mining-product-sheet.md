# Mine — product sheet

Status: split from the Earth sheet (`environment-product-sheet.md`) on Dec 17, 2026 at the owner's word · stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** a site file for a small mine, quarry or exploration project: put the site on a map, log drill holes and assays, plan a pit with every assumption on screen, keep the fleet serviced and the permits current, and say plainly which numbers are estimates.

## 0. Intake

Lenses merged in: `mining` (home, the whole lens). Action counts are `registerLensAction` calls in `server/domains/mining.js` (37 in all).

| Room (actions) | Actions | Keep / merge / move / drop |
|---|---|---|
| Sites and safety: `site-add`, `site-list`, `site-update`, `site-delete`, `site-set-location`, `incident-log`, `mining-dashboard` | 7 | Keep. Location on create, edit and delete with confirm, incident fields that match what MSHA asks for |
| MSHA: `msha-mine-lookup`, `msha-violations` | 2 | Keep, but only once the endpoint is verified (see Fix before ship) |
| Drill holes and model: `drillhole-*` (7), `block-model`, `grade-tonnage-curve` | 9 | Keep as the Geology room. Drill holes link to Earth's Geology samples rather than merging with them |
| Plan: `pit-design`, `pit-optimize`, `reserve-report` | 3 | Keep. `pit-optimize` is the honesty model (it lists `defaultsUsed` and a disclosure); the other two must match it |
| Fleet and schedule: `equipment-add`, `equipment-update`, `equipment-delete`, `fleet-dashboard`, `production-schedule`, `schedule-list` | 6 | Keep |
| Environmental: `compliance-log`, `compliance-list`, `compliance-update`, `reclamation-update`, `reclamation-list` | 5 | Keep, scoped to a mine site. Earth's Permits tab is the other copy; now that the apps are separate each keeps its own log with the same record fields |
| Map: `gis-layer` | 1 | Keep, on a real map with a list fallback |
| Quick calcs: `oreGradeCalc`, `blastDesign`, `safetyMetrics`, `resourceEstimate` | 4 | **Move** each into the room it serves: ore grade and resource estimate into Geology, blast design into Plan, safety rates into Sites and safety. Drop the mint, DM and publish stack in `MiningActionPanel` from Mine's screens; keep export |

**Main finding:** the lens has real depth (a drill database with edit controls, an IDW block model, a Lerchs-Grossmann pit optimizer with tests, a fleet board, permits and reclamation with bond status), but it shows defaults as results. The reserve statement, the pit design, the grade-tonnage curve and the production schedule all fill blanks with fixed numbers and say nothing, and the incident log takes "fatal" with no word about who must be told. Mine's users are mine geologists, planning engineers, safety and permit staff and small quarry owners, not the outdoor field users of Earth, which is why the owner split it out.

**Count change:** none. `docs/SHELF_LIST.md` already lists Mine as app 18 of 83. `docs/SUPER_APPS_MERGE_MAP.md` still shows Earth as 6 → 1 with mining inside; after the split its row should read 5 → 1.

**Fix before ship:**
- **Reserve statement from defaults.** `reserve-report` (`mining.js:1018-1070`) splits tonnage into Measured, Indicated and Inferred from a fixed drill-spacing table (60 m default gives 35/45/20), maps Measured straight to Proved and Indicated to Probable with no modifying factors, fills $5,000/t and 88% recovery when blank, labels it "JORC 2012" or "NI 43-101", and the screen calls recoverable value "In-situ value" (`MinePlanWorkbench.tsx:237`). The walk generated this from the defaults (issue 3). Require user-entered categories and modifying factors, refuse blanks, label it "Practice estimate, not a JORC, NI 43-101 or S-K 1300 statement; a Competent or Qualified Person signs any public report", and call the value what it is.
- **MSHA record reads clean when it isn't found.** `msha-violations` returns ok with "no violations found" on HTTP 404 (`mining.js:79`). The base URL `https://datamine.msha.gov/api` is unverified and the comment above it names a different source (inference: MSHA publishes its mine data as downloadable data sets, not this REST path). The walk's lookup failed with "fetch failed" (issue 32). A 404 must be "mine not found", and the room says "MSHA lookup unavailable" until the endpoint is checked.
- **Incident log with no reporting line.** `incident-log` (`mining.js:157`) accepts "serious" and "fatal" and stores one line of text. It must say that Concord reports nothing to MSHA and that an immediately reportable accident must be reported to MSHA within 15 minutes (30 CFR 50.10). Incidents can't be edited or deleted, and there are no fields for what MSHA's Form 7000-1 asks (inference: add date and time, injury class, days lost).
- **Blast design with no limits line.** `blastDesign` (`mining.js:19`) returns explosive per hole and a "fragmentation expected" grade from the powder factor alone. Add "for planning only; the licensed blaster and the site's blast plan govern" to every result.
- **Waste left out of the model.** `_miningComposites` skips every interval with grade 0 or below, so `block-model` and `pit-optimize` interpolate only from positive assays (inference: grades in waste zones come out too high). A blank assay and a real zero are also stored the same (`drillhole-log-interval`, `mining.js:381`). Keep zeros, store "not assayed" and "below detection" separately, and exclude only "not assayed".
- **Hidden defaults.** `pit-design` (`mining.js:796`) makes ore tonnes from total tonnes divided by (strip ratio + 1) with a default ratio of 3 and a default 120 m depth; `grade-tonnage-curve` (`mining.js:757`) treats every interval as a 15 m by 15 m column at 2.7 t/m³; `block-model` uses a 0.5 cutoff when none is given; `production-schedule` (`mining.js:863`) fills 50,000 t, six 90 t trucks, a 22 minute cycle and 78% efficiency. List `defaultsUsed` on every result, as `pit-optimize` does.
- **The map crashes the lens.** `GisPitMap` uses the shared `MapView`, which throws "WebGL2 is required" with no fallback (walk issue 1), and the walk found the GIS tab showing a list row, not a map (issue 31). Collars are placed by treating collar X and Y as metres east and north of the site point (`gis-layer`, `mining.js:1077`); label them "approximate".
- **Deletes with no confirm.** `site-delete` from a hover-only button that is invisible on touch (`MineSiteManager.tsx:69`, `143`), and `drillhole-delete` and `equipment-delete` the same way. `site-delete` removes only the site; its holes, equipment and schedules keep a site id that no longer exists (inference from `mining.js:149`).
- **"Simulated" badge on the user's own data.** The manifest marks mining `SIM_GRADE_A` (`lib/lenses/manifest.ts:3809`), so the header says "Simulated… Not real data" over real sites (walk issue 28).

Checked and fine: every action takes the user from `ctx.actor` (`mnActor`), never from request input; `guardAnonWrites` blocks anonymous writes; equipment and drill holes can only attach to the caller's own sites; `site-set-location` refuses blank coordinates (FIX-mining-008 server half); `pit-design` refuses a non-positive depth and a strip ratio over 1,000,000 (FIX-mining-002, -007).

Walk findings carried here from `docs/lens-dossiers/earth.md` (Rina, a mining and geology analyst; the walk outranks this code read):
- Issue 3 (reserve statement), issue 32 (MSHA 404) and issue 1 (map crash): safety and honesty items, build step 2 and 3.
- Issue 28: "Simulated" badge over user data. Build step 2.
- Issues 29 and 30: no location on site create, rows that can't be opened, and a statement not tied to a site's holes. Build step 4.
- Issue 31: GIS Map is a list, the header said "0 sites" until geo-referenced, and the placeholders -23.45 and 119.7 look like real values. Build step 5.
- Issue 33: two permit logs (here and Earth's Permits). Kept as two, same fields.
- Issues 11 and 12: DTU and "Lab workspace navigation" wording in the header. Build step 2.
- Open tickets: FIX-mining-001 (export downloads nothing), -004 (light mode stays dark), -005 and -010 (390 px), -009 (no search, filter or sort), -011 (edit controls), -012 (skip link).
- Passes to keep: MSHA failure shown as a failure, geo-referencing a site works, and the Environmental tab tied to the chosen site with reclamation and bond fields that make sense.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Exploration or mine geologist | acQuire, Micromine | Log a drill program | Core boxes and assay certificates from the lab | A drill database the resource geologist can load | Collars, surveys and intervals saved; intervals don't overlap or run past the hole's depth |
| Resource or planning engineer | Deswik, Whittle | Model the deposit and shell a pit | A drill database | A pit shell and schedule for a study, with assumptions listed | Same inputs give the same shell; every default is named on screen |
| Safety manager at a US quarry | MSHA Mine Data Retrieval System, VelocityEHS | Keep the incident log and check the mine's record | An MSHA Mine ID | Knows open citations; reportable accidents reported to MSHA directly | Lookup matches MSHA's own page; incident form shows the 15-minute reporting line |
| Permits and reclamation coordinator | Intelex, EHS Insight | Keep permits current and the bond in order | Six permits and a reclamation plan | No permit lapses; bond released when the land is reclaimed | Permits due within 60 days list first; disturbed and reclaimed acres add up |
| Fleet or production supervisor | Wenco reports, a maintenance spreadsheet | Plan the month and service the trucks | Eight trucks, two loaders | Trucks serviced before they break; tonnes on plan | Service-due flags at the hour mark; schedule says feasible or not and why |
| Small quarry or aggregate pit owner | Spreadsheets and paper permits | Track production, incidents and permits in one place | One pit, five staff | Ready for an inspector's visit | Site file shows production, incidents and permits for the year |

Real devices: a laptop in the site office (main); a phone or tablet in the pit for an incident or a service check, often with poor signal and gloves.

Won't do: sign or publish a JORC, NI 43-101 or S-K 1300 statement (a Competent or Qualified Person does); report accidents or file anything with MSHA or a state regulator; design blasts, slopes or ground support (licensed blasters and geotechnical engineers do); run live truck dispatch. Royalty, sale or bond payments wait on money work.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Site · create | Site with location | Must | name, kind, commodity, status, lat/lng by pin or typed, MSHA ID | none | `site-add`, `site-set-location`, `site-update` | a new site lands on the map |
| Site · change | Edit and delete with confirm | Must | edit every field; delete asks and lists what else goes | none | `site-update`, `site-delete` | deleting a site with holes asks first and removes or reassigns them |
| Safety · incident | Incident log | Must | date and time, severity, injury class, days lost, edit and delete; MSHA reporting line | 30 CFR 50 wording | `incident-log` (extended) | a fatal entry shows the reporting line before save |
| Safety · rates | TRIR and LTIR | Expected | hours, cases, NAICS benchmark with source | BLS benchmark typed by user | `safetyMetrics` | 2 cases in 100,000 hours gives 4.0 |
| Safety · record | MSHA mine and citations | Must | Mine ID, source time, "not found" vs "no citations" | MSHA data | `msha-mine-lookup`, `msha-violations` (fixed) | an unknown ID never shows a clean record |
| Geology · drill | Drill holes and intervals | Must | collar, azimuth, dip, depth; interval from, to, lithology, assay or "not assayed" or "below detection" | lithology list | `drillhole-*` | an interval past total depth or overlapping another is refused |
| Geology · model | Block model and grade-tonnage | Must | block size, cutoff, density, all shown; confident vs extrapolated blocks | none | `block-model`, `grade-tonnage-curve` (fixed) | zero-grade intervals count; defaults listed |
| Plan · shell | Pit optimizer | Must | price, recovery, costs, slope, density, each shown as given or default | none | `pit-optimize` | shell matches the existing test case; disclosure shown |
| Plan · statement | Practice reserve estimate | Must | user categories and modifying factors, no default price | disclosure line | `reserve-report` (fixed) | blank price is refused; label says practice estimate |
| Plan · design | Bench layout | Expected | depth, bench height, slope, bottom width, strip ratio as an input | none | `pit-design`, `blastDesign` | bench count equals depth over bench height |
| Fleet · service | Equipment and service due | Must | hours, status, next service | none | `equipment-*`, `fleet-dashboard` | unit past its service hours flags |
| Fleet · plan | Production schedule | Must | trucks, capacity, cycle, shifts, efficiency, days | none | `production-schedule`, `schedule-list` | infeasible target says how many days it really takes |
| Permits · track | Permits and reclamation | Must | category, status, expiry, bond, acres | none | `compliance-*`, `reclamation-*` | permit expiring in 30 days lists first |
| Map · see | Sites, collars and pit outline | Must | layers, list fallback | map tiles | `gis-layer` | with WebGL off, a list shows and nothing crashes |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and this PR's pitches: not The Calc Pad (green computation pad), not The Job Box (safety yellow, gang box), not The Flag Line (Earth's topo map and pink flagging), not The Departure Board (freight terminal), not Earth's unpicked B, The Core Tray.

**A. The Long Section (recommended).** A mine's drafting office: long sections and level plans drawn on waxed drafting linen, drill traces as thin lines crossing the ore body with assay ticks along them, grade shaded in coloured pencil, and the drafting rule that anything inferred is hatched and only what was drilled is solid. A site is a drawing set; each room is a sheet in it.
- **Signature: the trace.** When the server confirms a drill interval saved, the hole's trace extends down the section by that interval's length, banded by its grade. Block-model estimates are always drawn hatched and never turn solid, so an estimate can never look like a drilled result. A confirmed incident or permit change adds a dated revision line to the sheet's title block.
- **Palette family:** drafting-linen blue-white, sepia print lines, graphite hatching, pale ink-wash greys; **malachite** (the deep blue-green of the copper mineral) as the only action colour. Grade bands use one fixed sequential scale as data, never as buttons.
- **Type:** Tektur for site names and sheet titles (squared technical lettering, like stencilled plates on machinery), Gantari for controls, VT323 for depths, grades, tonnes and coordinates (the DEC terminal face of the site office's old dispatch screen; set at 16 px or larger so it stays legible on a tablet in the pit).
- **Check at pitch:** malachite against Travel's deco jade, Fitness's platform turquoise, Projects' signal teal and Events' pale ticket aqua; keep it deeper and greener than all four and only on actions. Voice names VT323 only as a fallback mono; if Voice takes it, Mine needs another. Drafting linen against Engineering's green computation pad and Trades' unpicked Blueprint; keep ours blue-white with sepia lines and no grid.

**B. The Weighbridge.** The scale office at the pit gate: a small window onto the truck deck and printed weigh tickets showing gross, tare and net. Signature: a ticket prints when the server confirms a production record. Risk: printed tickets sit close to The Stall's till roll and The Pass's thermal tickets, and it says little about drilling, planning or safety.

**C. The Headframe.** The steel headframe over a shaft, its sheave wheel and the cage stopping at each level. Signature: the cage drops to a level when an interval at that depth is confirmed. Risk: an underground image for a lens that mostly plans open pits and quarries, and a turning wheel invites motion with no event behind it.

## 4. First ten minutes and defaults

First open: "What do you run?" with four tiles: Exploration project, Open pit, Underground mine, Quarry or aggregate pit. Then **Add your site**: name, commodity, and location by GPS, pin or typed coordinates, with an optional MSHA Mine ID. Then three buttons: **Log a drill hole**, **Log an incident or inspection**, **Plan a pit**. Nothing is pre-filled with a price, recovery or density; each field shows a typical range as a hint and the result lists what was assumed.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Add a site | name typed | kind from the first-run tile | Sites and on the map | the site, location step open |
| Log a drill hole | "<site>-DH-<next number>" | vertical unless a survey is given, said in words | Geology, under its site | the hole, first interval row |
| Log an incident | "<site>, <date> <time>" | near miss by default | Sites and safety | the entry, with the MSHA line shown |
| Add a permit | category typed | pending review | Environmental | the permit, expiry field |

Empty states: Geology with no holes says "Log a drill hole and its intervals; the block model builds from them." Plan with no holes says what it needs and offers the bench calculator alone. MSHA when unreachable says "MSHA lookup is unavailable right now" and never shows a record. Map with no located sites says "Add a location to a site to see it here."

Selection rules: the chosen site stays across rooms and every room filters to it; every estimate carries a hatched mark and a "defaults used" line.

## 5. Data, in and out, edges

Save: a busy exploration program is 300 holes and 30,000 intervals; a quarry is one site, a few incidents and a dozen permits. Block models are capped at 20 by 20 by 12 blocks today; the result says when the cap was hit.

| In / out path | Round-trip test |
|---|---|
| Drill data in as collar, survey and assay CSVs (the three-table layout acQuire and Leapfrog use) | 300 holes in, interval count and depths match |
| Drill data out in the same layout | re-import gives the same model |
| Block model and pit shell out as CSV | block count and tonnes match the screen |
| Permits out as .ics expiry reminders | dates land in the user's calendar |
| Production schedule out as CSV | daily tonnes add to the target |

| Job | Edge case | Test or reason |
|---|---|---|
| Drill | interval overlaps or runs past total depth | refused with the conflicting interval named |
| Drill | assay "<0.01" or not yet back from the lab | stored as below detection or not assayed, never as 0 |
| Model | holes far apart | blocks far from data drawn hatched as extrapolated |
| MSHA | ID not found, or service down | two different messages; neither shows a clean record |
| Map | WebGL missing | list of sites and collars, no crash |
| Site | deleted with holes and trucks attached | asks, then removes or reassigns, never orphans |
| Plan | grid cap reached | result says the model was capped and at what size |

## Build plan

1. Owner picks the identity. (The split from Earth was decided Dec 17.)
2. Safety and honesty first: `reserve-report` disclosure and no defaults; `msha-violations` 404 and an endpoint check; the incident reporting line and fields; the blast design line; "Simulated" badge to Workspace; DTU and host-nav wording off Mine's screens. Tests: one per action.
3. Map fallback in the shared `MapView` (the same fix Earth needs), then the GIS room on a real map with labelled approximate collars.
4. Models that keep zeros: separate "not assayed" and "below detection"; interval overlap and depth checks; `defaultsUsed` on block model, grade-tonnage, pit design and schedule; reserve statement tied to a site's holes.
5. Sites: location on create, edit and delete with confirm, cascade or reassign on delete, search, filter and sort (FIX-mining-009, -011).
6. Rooms: Sites and safety, Geology, Plan, Fleet, Environmental, Map; quick calcs move into their rooms; own route `/lenses/mining` kept, no domain deleted.
7. In and out: drill CSVs, block and shell CSV, permit .ics; fix export (FIX-mining-001).
8. Phone and access: 390 px layout, light mode, skip link (FIX-mining-004, -005, -010, -012).
9. Builder walk, then a role walk as a quarry safety manager and a geologist logging a drill program.

Reuse: all 37 mining actions; `MineSiteManager`, `GeologyWorkbench` (already has interval edit with `StickyDeleteConfirm`), `MinePlanWorkbench`, `FleetManager`, `EnvironmentalCompliance`, `MshaLookup`, `GisPitMap`; the pit optimizer's disclosure and `defaultsUsed` pattern (`mining.js:748`) as the model for every estimate; existing tests `mining-pit-optimize.test.js`, `mining-edit-controls.test.js`, `depth/mining-behavior.test.js`.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
