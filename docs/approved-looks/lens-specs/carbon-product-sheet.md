# Carbon — product sheet

Status: split from the Earth sheet (`environment-product-sheet.md`) on Dec 17, 2026 at the owner's word · stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** a carbon ledger for a small business or a single project: log the year's bills and trips, see tonnes by scope with every factor and source shown, hand a reviewer an inventory they can trace, and keep a record of credits and certificates bought or retired elsewhere.

## 0. Intake

Lenses merged in: the carbon desk of `environment` (home for now; the app gets its own route), the credit records of `forestry`, and the "Emissions log" store in environment's `FieldOpsPanel`. Action counts are `registerLensAction` calls in the named files.

| Domain | Actions | Keep / merge / move / drop |
|---|---|---|
| environment (carbon desk) | 30 | Keep as the core: `emission-factors-*` (2), `activities-*` (log, list, delete, import), `suppliers-*` (4), `targets-*` (3), `projects-*` (3), `recs-*` (3), `offsets-*` (3), `dashboard-summary`, `footprint-breakdown`, `emissions-trend`, `inventory-report`, `scenario-model`, `activity-set-verification`, `audit-trail`. **Drop** `epa-ejscreen` (EPA retired the tool in February 2025; the macro already says so) |
| forestry (credits) | 4 | **Merge** `carbon-credit-list` and `carbon-credit-retire` into the credits room as records of credits issued by a real registry (retire today refuses anything not "verified", `forestry.js:1020`, so it must accept a held record once verify is gone). **Drop** `carbon-credit-issue` and `carbon-credit-verify`: Concord is not a registry |
| environment `FieldOpsPanel` "Emissions log" | 0 (generic `CarbonEntry` store) | **Drop** after migrating any rows into `activities-*`. It shows a second total that disagrees with the desk |
| eco (`OrganizationESGPanel`) | 1 (`sustainabilityScore`) | Stays in Eco. The shelf list says Org ESG could move here later; the owner picks. Eco's personal footprint (`carbonFootprint`, `footprint-*`) stays in Eco |

Stays in Earth: `noaa-climate-stations`, the air, water and Superfund lookups, and `forestry.carbonSequestration` (a rough stand estimate for the Woods kit, not a credit). Earth's GHG desk tab and Forestry's "Carbon-Credit Registry" panel leave Earth and redirect here.

**Main finding:** the desk is already close to a real product (the walk saw live tonnes as you type, four report frameworks, JSON and CSV out, and an honest supplier button). What stops it are four honesty problems: credits that the owner can "verify" and serial-number themselves, retired offsets subtracted from the inventory, rows the owner can mark "verified" with no reviewer, and two stores that disagree. Fix those and group 14 sub-tabs into five rooms.

**Count change:** none. `docs/SHELF_LIST.md` already lists Carbon as app 17 of 83. `docs/SUPER_APPS_MERGE_MAP.md` still shows Earth as 6 → 1; after the split its row should read 5 → 1, with Carbon and Mine counted on the shelf list.

**Fix before ship:**
- **Self-made credits.** `forestry.carbon-credit-verify` (`forestry.js:999-1012`) marks a credit "verified" for any verifier name typed and builds a registry-style serial from the registry text (type "Verra" and it prints "VERRA-2026-…"). `carbon-credit-issue` (`forestry.js:962`) defaults to $25 a tonne and the panel is titled "Carbon-Credit Registry" with an "Issue credit" button (`CarbonCreditPanel.tsx:103`). Remove issue and verify. A credit record holds the registry's own serial, typed by the user, and says "recorded by you, not checked against the registry".
- **Offsets netted from the inventory.** `inventory-report` (`environment.js:879`, `899`) and `dashboard-summary` (`environment.js:725`) print "net emissions" as gross minus every retired offset, from any year. The GHG Protocol Corporate Standard and CSRD (ESRS E1) report gross emissions and credits separately. Show gross only; list retirements beside it, filtered to the reporting year.
- **Self-verification.** `activity-set-verification` (`environment.js:1048`) lets the owner set their own rows to "verified" with any verifier text, and the inventory prints a "verified %". Rename the states to "reviewed by you" unless a named outside reviewer and a document are attached, and print "self-reviewed" in the report.
- **Two stores.** The walk logged 2.17 t in the desk while the "Carbon Tracker" tab said "No carbon tracking data yet" (`FieldOpsPanel.tsx:273`, `3365`). One store.
- **Wrong grid factor for New York City.** "New York" uses eGRID NYUP (upstate) at 0.181 kg/kWh (`environment.js:238`); the city is subregion NYCW, which runs higher (inference; check the current eGRID table). Only four grid choices exist (US average, CA, TX, NY). Pick the subregion by ZIP and show the eGRID year.
- **A promise the math doesn't keep.** The RECs empty state says RECs "reduce market-based Scope 2 emissions" (`RECsLedger.tsx:72`), but no market-based figure exists anywhere. Either build market-based Scope 2 or change the line.
- **"On track" in January.** `targets-progress` (`environment.js:421`) compares this year to date with a full base year, so early in the year every target reads on track; `dashboard-summary`'s year-on-year compares year to date with all of last year. Compare like periods or label "year to date".
- **"Purchase" that buys nothing.** `recs-purchase` and `offsets-purchase` (`environment.js:508`, `555`) only record a purchase made elsewhere (the buttons already say "Log purchase"). Rename the actions to `*-record`. Buying inside the app waits on money work.
- `activities-log` (`environment.js:288`) accepts any date string; `activities-import` checks YYYY-MM-DD. Validate both the same way.
- EJScreen tab still mounted (`CarbonWorkbenchPanel.tsx:91`). Remove it.

Checked and fine: every action takes the user from `ctx.actor` (`envActor`, `frActor`), never from request input, and `guardAnonWrites` blocks anonymous writes. `suppliers-invite` says plainly that Concord sends nothing. REC and offset serials are user-typed, never invented. Every factor carries its EPA table as `source`.

Duplicates: two report builders (`ReportsBuilder.tsx` over `dashboard-summary`, `InventoryReportBuilder.tsx` over `inventory-report`); two credit ledgers (environment `offsets-*` and forestry `carbon-credit-*`); two emissions stores (above).

Walk findings carried here from `docs/lens-dossiers/earth.md` (Marcus, a sustainability lead; the walk outranks this code read):
- Issue 4: credits issued and self-verified with a registry-style serial. Safety item, build step 2.
- Issues 5 and 6: two carbon stores that disagree, and a "No carbon tracking data" box on Earth's Sites tab. Build step 3.
- Issue 22: 14 sub-tabs, a green accent unlike the rest of the lens, and an empty Footprint with no start button. Build step 5.
- Issues 23, 24 and 25: New York City on the upstate factor, no market-based Scope 2, supplier spend missing from Scope 3. Build step 6.
- Issue 26: "Mark invited" only records a flag; keep it honest and label it "Mark as contacted".
- Issue 27: the EJScreen tab. Build step 2.
- Open tickets: FIX-environment-005 (activity delete with no confirm, no edit, no search) and the Projects half of FIX-environment-002 (Add not re-tested).
- Passes to keep: live tonnes as you type, the four frameworks with JSON and CSV export, supplier Add, and an invite button that says Concord sends nothing.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Office or operations manager at a 20-person company | Normative, Greenly | Measure last year's footprint | A folder of 12 electric and gas bills, fuel receipts, a travel export | Tonnes by scope to answer a customer's questionnaire | Each bill is a row with factor and source; the total matches kWh times factor by hand |
| Sustainability lead | Watershed, Persefoni | Build an inventory a reviewer can trace | A year of activities | A GHG Protocol, CDP, GRI or CSRD inventory handed to an auditor | Every line shows amount, unit, factor, source and who reviewed it; gross and credits apart; JSON and CSV round-trip |
| Supplier answering a big customer | CDP Supply Chain, EcoVadis | Send Scope 1 and 2 to a customer | A customer's email asking for numbers | Numbers sent with the method named | The figures sent equal the inventory's Scope 1 and 2 for that year |
| Procurement lead | Persefoni supplier portal | Estimate Scope 3 from suppliers | A spend list of 40 suppliers | Top emitters asked for their own figures | Spend turns into a labelled estimate; disclosed figures replace estimates |
| Owner setting a target | SBTi target tools, Watershed | Set a target and plan cuts | A base year | A target with projects that close the gap | Trend shows actual against the straight-line path; scenario shows the gap left |
| Small landowner or project developer | Verra and Climate Action Reserve registry accounts | Keep a record of credits issued and retired | Credits issued by a registry | Knows what is still held and what was retired, with serials | Each record carries the registry's serial typed by the user; retired ones are dated |

Real devices: a laptop at a desk with spreadsheets (the main one); a phone for snapping a bill and checking a total.

Won't do: issue, verify, sell or transfer credits (Concord is not a registry); give assurance (an outside verifier signs); file anything with CDP, a regulator or a registry; calculate a personal footprint (that stays in Eco). Buying RECs or offsets inside the app, and any payment, waits on money work; until then the app only records what was bought elsewhere.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Log · bill | Activity entry with live tonnes | Must | factor, amount, unit, date, facility, category, notes | EPA factors with table and year | `activities-log`, `emission-factors-list` | 12,000 kWh in a named subregion equals kWh times that factor |
| Log · grid | Electricity by eGRID subregion | Must | ZIP or subregion picker, eGRID year shown | eGRID subregion table | **new** subregion factors in `EMISSION_FACTORS` | a NYC ZIP picks NYCW, an Albany ZIP picks NYUP |
| Log · bulk | Spreadsheet import | Must | column map, row errors listed | template CSV | `activities-import` | 1,000 rows in; bad rows listed by number, nothing silently dropped |
| Log · fix | Edit and delete with confirm | Must | edit amount or factor, delete asks first, history kept | none | `activities-delete`, **new** `activities-update`, `audit-trail` | a deleted row shows in the trail with who and when |
| Scope 2 · market | Market-based column | Must | REC MWh applied to the year's kWh, never above it | none | **new** in `inventory-report`, reads `recs-*` | RECs lower market-based only; location-based unchanged |
| Scope 3 · spend | Spend-based supplier estimate | Must | spend, category, factor, "estimate" label | spend factors with source | `suppliers-*`, **new** estimate in `inventory-report` | $50,000 of paper shows an estimate that leaves once the supplier discloses |
| Suppliers · ask | Record asked and answered | Expected | "Mark as contacted", disclosure tonnes and year | none | `suppliers-invite`, `suppliers-record-disclosure` | no message leaves Concord; status changes only |
| Targets · track | Target and like-for-like progress | Must | base year, target year, scopes, percent | SBTi wording, no offsets counted | `targets-*`, `emissions-trend` | in March, progress compares Jan to Mar with Jan to Mar |
| Targets · plan | Projects and scenarios | Expected | reduction per year, start year, growth | none | `projects-*`, `scenario-model` | two projects lower the line from their start years |
| Inventory · report | Inventory for a framework | Must | year, framework, boundary, gross by scope, credits apart, reviewer state | GHG Protocol, CDP, GRI, CSRD headings | `inventory-report` | gross never changes when an offset is retired |
| Inventory · review | Reviewer trail | Must | reviewed by you, outside reviewer with name and document, rejected | none | `activity-set-verification`, `audit-trail` | self-review never prints as verified |
| Credits · record | Credits and certificates held and retired | Must | registry, project, vintage, tonnes or MWh, user-typed serial, retirement year | registry names | `offsets-*`, `recs-*`, `carbon-credit-list`, `carbon-credit-retire` | no serial is ever generated; retiring twice is refused |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and this PR's pitches: not The Green-Bar (fanfold ledger), not The Punch Clock (carbon-copy blue, card stock), not The Herbarium (archival slips), not The Pass (the spike), not The Flag Line (Earth, its sister app).

**A. The Ice Core (recommended).** A core store at minus 36 degrees: long cylinders of glacier ice in split aluminium trays, every year a visible layer, the air of that year sealed in bubbles that anyone can read back later. That is what an inventory should be: each year's record sealed so a reviewer can trace it. Each reporting year is a core section; each logged activity is a bubble in that year's layer, sized by tonnes, grouped by scope.
- **Signature: the freeze.** When the server confirms an activity saved, its bubble freezes into the year's layer with a small frost line. A deleted or corrected row never vanishes: it leaves a drill mark in the layer that opens its audit-trail note. When the server returns a saved inventory, the section is capped and labelled with the year and framework.
- **Palette family:** frost white, cold aluminium grey, glacial blue-grey shadows, black grease-pencil ink; **ash-band umber** (the dark brown of the volcanic ash layers glaciologists use to date a core) as the only action colour. A warm brown against cold ice keeps the one thing you press easy to find. Scopes use three fixed greys of ice clarity as data, never as buttons.
- **Type:** Encode Sans Semi Expanded for year labels and room titles (wide and calm, like stencilled freezer-door lettering), Radio Canada for controls (drawn for a broadcaster's screens, clear at small sizes), Nanum Gothic Coding for tonnes, factors, kWh and dates.
- **Check at pitch:** umber against Atlas's tourist-sign brown (keep ours darker and cooler, nearer black-brown) and the warm browns other sheets use as neutrals (Food's rust, Travel's cognac, Productivity's brick pressboard); umber is the only brown here and only on actions. The cold blue-grey neutrals against The Pneumatic Tube's frosted glass; keep ours whiter and colder, with no violet.

**B. The Gas Holder.** A Victorian gasometer: the iron guide frame, the bell that rises as gas fills it, a painted band on the frame for the target. Signature: the bell rises one lift when the server confirms an activity, and the band is the year's target. Risk: one rising tank reads as a single total and invites subtracting credits from it, which the reporting rules forbid; industrial iron also sits near The Departure Board.

**C. The Duplicate Book.** A carbonless receipt book: every entry written once, the copy torn off for the reviewer. Signature: the copy tears into the reviewer's tray only when the server saves the row. Risk: it sits close to The Punch Clock's carbon-copy blue and The Stall's till roll, and reads as bookkeeping rather than climate.

## 4. First ten minutes and defaults

First open: "What are you measuring?" with three tiles: My company or office, A project or event, Credits I hold. Then two questions: which year (last calendar year by default) and where the electricity is (a ZIP, which sets the eGRID subregion and shows it). Then three buttons: **Log a bill**, **Import a spreadsheet**, **Add a supplier**.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Log a bill | "<facility> electricity, <month>" | factor from the bill type, subregion from the ZIP | Log, in its year | the row, amount field ready for the next bill |
| Import a spreadsheet | file name and date | column map from the template | Log, rows listed with errors | the error list, if any |
| Add a supplier | name typed | spend-based estimate on | Suppliers | the supplier, spend field |
| Record a credit | "<registry> <vintage>" | held | Credits | the record, serial field |

Empty states: Log says "Start with one electricity bill. Every row shows the factor and where it came from." Inventory with no rows says which year it is reading and offers "Log your first activity". Credits says "Record credits or certificates you bought or were issued elsewhere. Concord doesn't buy, sell or verify them."

Selection rules: the chosen year stays across rooms; every tonne on screen shows its factor's source on hover or tap; gross and credits never share one number.

## 5. Data, in and out, edges

Save: a small business logs 50 to 300 rows a year; a busy project 2,000. Each row keeps the factor value and source it was calculated with, so a later factor update never rewrites a past year without a visible "recalculate with eGRID <year>" step.

| In / out path | Round-trip test |
|---|---|
| Activities in from CSV (template or a Watershed-style export) | 1,000 rows in, totals equal the source sheet |
| Inventory out as JSON and CSV | re-import of the CSV gives the same gross by scope |
| Inventory out as PDF for the reviewer | totals match the screen; reviewer states printed |
| Credits and RECs out as CSV | serials and retirement years intact |
| Supplier list in and out as CSV | spend and disclosures intact |

| Job | Edge case | Test or reason |
|---|---|---|
| Log | a bill spans two months or two years | split by days into each period, shown |
| Log | factor table updated after the year closed | old rows keep their factor until the user recalculates |
| Scope 2 | RECs exceed the year's kWh | market-based floors at zero and says so |
| Credits | offset retired in a different year | listed in that year only |
| Inventory | row deleted after a report was saved | the saved report keeps it; the trail shows the deletion |
| Suppliers | disclosure in a different year or unit | asks for year and unit, never guesses |
| Import | blank amount, zero, negative, text in a number column | row refused with its number and reason |

## Build plan

1. Owner picks the identity. (The split from Earth was decided Dec 17.)
2. Safety and honesty first (walk issues 4 and 27, and the code items above): remove credit issue and verify and generated serials; stop subtracting offsets from the inventory and filter retirements to the year; self-review labels; like-for-like target progress; rename `*-purchase` to `*-record`; date validation; drop the EJScreen tab and the RECs line that promises market-based Scope 2. Tests: one per action, including "no serial is generated" and "gross is unchanged after a retirement".
3. One store: migrate `CarbonEntry` rows into `activities-*`, remove the "Emissions log" tab and the carbon box on Earth's Sites. Test: a row logged anywhere shows in every Carbon view.
4. Own route `/lenses/carbon` as a thin mount over the environment carbon actions; Earth's GHG desk tab and Forestry's credit panel redirect there; no domain deleted.
5. Five rooms in place of 14 sub-tabs: Log (activities, import, factors), Suppliers, Targets (targets, projects, scenarios, trend), Inventory (footprint, report, reviewer trail), Credits (offsets, RECs, forestry credit records). One report builder.
6. Factors: eGRID subregions by ZIP with year, market-based Scope 2, spend-based Scope 3, an `activities-update` action.
7. In and out: CSV template, PDF inventory, credit CSV.
8. Builder walk at 1280 and 390 px, then a role walk as an office manager logging a year of bills and handing the inventory to a reviewer.

Reuse: environment's 30 carbon actions and `EmissionsActivitiesPanel`, `ActivityImportPanel`, `EmissionFactorsLibrary`, `SuppliersPortal`, `TargetsTracker`, `ProjectsBacklog`, `ScenarioModeler`, `RECsLedger`, `OffsetsLedger`, `CarbonFootprintDashboard`, `InventoryReportBuilder`, `AuditTrailPanel`; forestry's `carbon-credit-list` and `carbon-credit-retire` with `CarbonCreditPanel`'s list view.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
