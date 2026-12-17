# Automotive — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** keep every car in the household running and legal: log fill-ups at the pump, know what service is due before the light comes on, never let insurance or registration lapse, and hand a buyer the full service record when you sell.

## 0. Intake

Lenses merged in: `automotive` (home) only. Nothing folds in from `docs/STANDALONE_APPS_SORT.md` or `docs/SHELF_LIST.md`, and no row in `docs/SUPER_APPS_MERGE_MAP.md` sends pieces here or takes pieces away. There is no walk dossier for this app yet.

**Which plan this follows.** `lib/lenses/lens-status.ts:957` marks `automotive` as `hybrid` with `mergeTarget: 'trades'` and the rationale "Automotive service trades". The sort and the shelf (app 48) keep it as its own product, because its users are car owners, not tradespeople, and the code agrees: every one of the 60 actions is about owning a car (garage, fuel, service log, renewals), not running a repair shop. The old repair-shop CRUD scaffold that matched the trades reading was deleted in the Wave 3 rebuild (`page.tsx` header note). Fix lens-status to say `product`. A small business that dispatches vans stays in Operations, which already holds fleet and hours of service; its owner can still log a van's upkeep here. The app count does not change.

| Group (`server/domains/automotive.js`) | Actions | Keep / merge / move / drop |
|---|---|---|
| Garage: `vehicles-*` (4), `fuel-*` (4), `service-*` (4), `schedule-list/create/delete`, `service-reminders`, `expenses-*` (4), `trips-*` (4) | 24 | **Keep as the core.** Per-user stores keyed by the signed-in account; delete cascades to every child store |
| Documents: `documents-*` (4) | 4 | **Merge into renewals.** Both hold insurance, registration, inspection and warranty with an expiry date |
| Renewals: `renewals-create/list/upcoming/update/delete` | 5 | Keep as the one paperwork store, with the document photo attached |
| Rollups: `vehicle-stats`, `automotive-dashboard-summary`, `cost-of-ownership`, `compare-vehicles`, `predictive-maintenance` | 5 | Keep, but share one cost-per-mile and one MPG function (three formulas today) |
| NHTSA: `vin-decode`, `vin-report-list`, `recall-lookup` | 3 | Keep. Real vPIC and recalls APIs, no key, honest failure on outage |
| NHTSA `feed` | 1 | **Move** to the platform's public feed job. A user's click should not mint public global DTUs |
| Reference calculators: `diagnosticLookup`, `maintenanceSchedule`, `fuelEfficiency`, `repairEstimate` | 4 | Keep `diagnosticLookup` as the code lookup. **Drop** `maintenanceSchedule` and `fuelEfficiency` from the UI (the garage does both from real logs). Keep `repairEstimate` as a quote checker after its fixes |
| OBD: `obd-import`, `obd-list`, `obd-delete` | 3 | Keep the store and manual entry; the Bluetooth path needs building (see fix 1) |
| Photos: `attachments-add/list/delete` | 3 | Keep, but upload through `POST /api/artifact/upload` and store only the link |
| Shops and appointments: `shops-create/geocode/list/delete`, `appointments-*` (4) | 8 | Keep. Geocoding goes through the shared Nominatim door with an honest 503 |

Total: 60 unique action names, all in `automotive.js`, none inline in `server.js`.

Surfaces today (`app/lenses/automotive/page.tsx`, four views): Garage (`GarageSection.tsx`, 824 lines) keep as the main room. Service & tools stacks three panels: `AdvancedToolsPanel` (keep its seven tabs as rooms), `FuelRepairPanel` (drop: a second fuel log kept in browser lens-state, apart from the garage's), `AutomotiveActionPanel` "Vehicle bench" (drop: a third VIN and recall form plus mint, DM, publish and an agent). VIN & recalls (`VinDecoder`) keep. History (`VehicleHistory`) merge into the VIN room under an honest name. Shared chrome in the body (`NorthStarFrame`, `DepthBadge`, `LensFeedButton`) comes out under playbook rule 1.

**Fix before ship** (ranked):
1. **The OBD dongle button pretends to stream.** `connectDongle` (`AdvancedToolsPanel.tsx:439`) pairs any Bluetooth device, never opens the ELM327 characteristic or reads a PID, then says "Connected to … live PID streaming continues". Nothing is read. The capability map's "OBD-II live telemetry" is not true. Build the read loop or say "Pairing only. Enter readings by hand."
2. **"Overdue" maintenance is made up.** `maintenanceSchedule` works out what is due from `mileage % interval`, as if every service happened at an exact multiple, ignores the owner's own service log, and marks anything within 10% of an interval "overdue" and "due-now". The History view's "Pull report" shows "N overdue services" from it. Use `service-reminders`, which reads the owner's schedule and log.
3. **Unknown fault codes get a made-up severity.** `diagnosticLookup` guesses severity from the code's number when a code is not in the table, and for any number under 100 tells the user to "Stop driving" and repair immediately (`automotive.js:80`). The table holds 94 codes (83 powertrain, 11 body, chassis and network) while the domain header says 200+. Cost ranges are unsourced. An unknown code must say "not in our list" with no severity, and every result needs "a mechanic decides whether the car is safe to drive".
4. **"Vehicle history" is not a history.** `VehicleHistory` calls itself a "Carfax-style" report, but it is a VIN decode plus model-year recalls. It has no title, accident, owner or odometer records. Rename it "VIN and recalls" and say what it does not contain.
5. **Recalls are for the model, not the car.** `recall-lookup` asks by make, model and year, so it cannot know whether this car was fixed. The bench's agent prompt says "Open recalls" and "No active recalls". Say "recalls issued for this model year; check your VIN at nhtsa.gov to see if yours was repaired".
6. **Publishing a VIN in public.** The bench's Publish mints a public DTU holding the VIN decode, and DM sends to a typed raw user id. A VIN identifies one car. Drop both with the bench.
7. **MPG is wrong for partial fills and for metric cars.** `fuel-list` divides by the current fill's volume only, so a partial fill skews the next full one; lifetime MPG adds partial fills in. Labels say MPG and "mi" even when the car is set to km and litres. Sum volume since the last full tank and show km/L or L/100 km.
8. **Spend drifts after edits.** A fill-up or service mirrors an expense, but `fuel-update` and `service-update` change the cost without touching that expense, so 12-month spend and cost per mile go stale.
9. **Photos stored inside lens state.** `attachments-add` stores the whole photo as a data URI in `STATE.automotiveLens`, with no size or type check, saved with every state save. Route through artifact upload.
10. **Numbers with no source.** `repairEstimate` adds a fixed 8% tax and says "Estimate seems reasonable" under $3,000; the client defaults the shop rate to $120. `cost-of-ownership` uses the record's creation date as the purchase date for cost per month. Remove the tax and the verdict unless entered; ask for the purchase date.
11. **Public feed on a click.** `feed` mints up to 15 public, global recall DTUs per call for any signed-in user, defaulting to "honda accord 2024" when no car is given.
12. **Chrome and dialogs.** 11 `prompt()` dialogs in `GarageSection`, 28 lines with inline hex colours, `NorthStarFrame` in the body.

Duplicates: documents and renewals; three fuel economy paths (`fuel-list`, `fuelEfficiency`, `vehicle-stats`); three cost-per-mile formulas (`vehicle-stats`, `compare-vehicles`, `cost-of-ownership`); VIN decode and recall lookup mounted in three panels; `maintenanceSchedule` beside `service-reminders` and `predictive-maintenance`.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Car owner | Drivvo, Fuelly | Log a fill-up at the pump | Standing at the pump, phone in one hand | Knows the real fuel economy and what driving costs | Fill-up saved in under 20 seconds; economy matches a hand calculation over three full tanks |
| Car owner | CARFAX Car Care | Get the oil changed on time | Last change was "sometime in spring" | The service happens before it is overdue | Reminder shows due miles and date from the owner's own schedule; the shop visit is logged |
| Driver with a warning light | OBD Auto Doctor, a $20 code reader | Understand a check-engine code | Light on, code P0420 from a reader | Books a shop instead of guessing | Code meaning, likely causes, "a mechanic decides", then a shop and an appointment |
| Household manager (two or three cars) | Drivvo, a paper folder | Keep insurance, registration and inspection current | Three cars, dates in a drawer | Nothing lapses | Every renewal listed with days left; a calendar file with the dates |
| Seller | CARFAX Car Care, a receipt folder | Prove the car was looked after | Selling the car privately | The buyer reads the record on their phone | A service record PDF with dates, miles, shops and receipt photos |
| Used-car buyer | NHTSA VIN lookup | Check a car before buying | A VIN from a listing | Asks the seller the right questions | Decoded spec and the model year's recalls, with the honest limit |
| Self-employed driver | MileIQ, Everlance | Keep a mileage log for taxes | Trips in memory | The accountant takes the log | Trips export as CSV with date, purpose, from, to and miles |

Real devices: a phone at 390 px at the pump (one hand, glare); a phone camera for receipts and the odometer; a Bluetooth ELM327 dongle (owner test, Chrome on Android or desktop only, since iOS Safari has no Web Bluetooth); a laptop for the cost views and exports.

Won't do: diagnose a car or say it is safe to drive (shown on every code result); vehicle history reports with titles, accidents and owners (that data is sold, not free); live GPS trip tracking (a web page cannot track in the background, so trips are logged by hand); pay shops, insurers or the DMV, since payments wait on money work.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Garage · add | Add a car | Must | VIN decode fills year, make, model, engine; name, plate, odometer, units (mi/km, gal/L), photo | none | `vin-decode`, `vehicles-create` | a real VIN fills the form; km car shows km everywhere |
| Fuel · log | Fill-up | Must | odometer, volume, total or price per unit, grade, full or partial, station, receipt photo | none | `fuel-log` | partial then full fill gives the right economy |
| Fuel · economy | Economy and cost per distance | Must | per fill, lifetime, last 3 tanks, MPG, km/L or L/100 km | none | one shared function behind `fuel-list` and `vehicle-stats` | matches a hand calculation |
| Service · log | Service record | Must | type, date, odometer, cost, shop, notes, receipt photo | none | `service-log`, `attachments-add` | cost lands once in spend, and edits follow |
| Service · due | Reminders | Must | interval by miles and months, last done from the log, due soon and overdue, snooze | starter schedule (typical intervals, labelled) | `schedule-create`, `service-reminders`, `predictive-maintenance` | logging an oil change resets its reminder |
| Paperwork · renew | Renewals | Must | kind, provider, policy number, date, mileage cap, reminder days, document photo | none | `renewals-*` (documents merged in) | a renewal 10 days out shows due soon on the Garage |
| Money · spend | Expenses by category | Must | ten categories, 12 months, per car, per distance | none | `expenses-*`, `cost-of-ownership` | totals equal the sum of fills, services and others |
| Light on · code | Fault code lookup | Must | code, system, meaning, causes, "not in our list", mechanic line | DTC table with its source | `diagnosticLookup` | P0420 explains; P0999 says not in list, no severity |
| Light on · shop | Shops and appointments | Must | saved shops with map pin, appointment date, time, status | none | `shops-*`, `appointments-*` | appointment completed offers "log this service" |
| Buy · check | VIN and recalls | Must | decode, model-year recalls, the "not your car" limit | none | `vin-decode`, `recall-lookup` | NHTSA outage shows an honest error |
| Sell · prove | Service record export | Must | PDF and CSV per car, with receipt photos | none | **to build** | the PDF opens on a phone with every entry |
| Tax · trips | Mileage log | Expected | purpose, from, to, distance, CSV | none | `trips-*` | business miles total matches the CSV |
| Compare | Compare cars | Expected | economy, spend, cost per distance side by side | none | `compare-vehicles` | numbers equal each car's own stats |
| Engine data | OBD readings | Later | live PIDs from a dongle, or typed in | none | `obd-*` plus a read loop to build | a real dongle reports RPM |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and every A pitched in this PR: not The Job Box's gang box and safety yellow (Trades), not The Departure Board's split flaps, not The Steamer Trunk's labels, not The Fingerpost's road signs.

**A. The Glovebox (recommended).** The glovebox of a well-kept car, opened: the owner's manual, a clear vinyl sleeve holding the registration and insurance card, a stack of thermal receipts held with a clip, a tyre gauge, and the little static-cling service sticker from the top corner of the windshield. Every car in the household has its own glovebox.
- **Signature: the windshield sticker.** When the server records a service and `service-reminders` returns the new due point, a fresh sticker is printed with the next due miles and date and slides onto the corner of the car's card, covering the old one. A sticker turns to "overdue" only when the server says the odometer or date has passed it. Nothing prints until the save is confirmed.
- **Palette family:** dove-grey grained dashboard plastic, clear vinyl, thermal receipt paper with faded grey print, a chrome latch, and washer-fluid blue as the only action colour.
- **Type:** Russo One for car names and room titles (badge lettering, large sizes only), Titillium Web for controls, Major Mono Display for odometer readings and the sticker's due miles (large sizes only); smaller dates and money use Titillium Web's tabular figures.
- **Rooms:** Garage, Fuel, Service, Paperwork, Money, Light on (codes, shops, appointments), VIN check.
- **Check at pitch:** washer-fluid blue sits near The Almanac's sky blue, Conkay's arc-reactor cyan and The Box Office's ticket aqua (Events). Keep it a clear mid blue, darker than sky blue and with no green in it, never on buff paper and never on a near-black ground. Atlas pitched "The Glovebox Map" as its C (a folded road map, not claimed); this direction is the paperwork, not the map, so keep maps out of it.

**B. The Odometer.** A mechanical odometer with rolling white-on-black number drums and a tenths wheel in reverse colours. Signature: the drums roll to a new reading only when the server records a fill-up or service odometer. Risk: rolling characters sit close to The Departure Board's split-flap signature, and the direction says little about paperwork and renewals.

**C. The Forecourt.** A 1950s service station: pump globes, an oil-can pyramid, a hand-painted price board. Signature: the pump's dial spins to the fill-up total when the server saves it. Risk: it is about fuel only, so it fits electric cars and renewals badly, and its shopfront feel is near The Stall.

## 4. First ten minutes and defaults

First open: "Add your first car." One field for the VIN, with "No VIN handy? Pick year, make and model" under it. After the decode: name (default "<year> <make> <model>"), odometer, units. Then the recall check runs once for the model year and shows its limit line. Then "Start a maintenance schedule?" offers the typical intervals as a checklist, each labelled "typical; check your owner's manual", and nothing is added until the owner ticks it.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Add a car | "<year> <make> <model>" | units from the owner's choice | Garage, first card | the car, odometer field |
| Log fill-up | "F-000001" | full tank by default, unit from the car | Fuel, top of list | the new row, economy shown if a previous full tank exists |
| Log service | the service type typed | cost mirrored once to Money | Service, top of list | the matching reminder, now reset |
| Add renewal | the kind picked | reminder 30 days before | Paperwork, sorted by date | the renewal, photo slot open |
| New appointment | "<service> at <shop>" | scheduled | Light on, upcoming | the appointment |

Empty states: Fuel with no fill-ups says "Log two full tanks and your real fuel economy appears here." Service with no schedule says "Add what your manual asks for, or start from the typical list." Paperwork empty says "Add insurance and registration so neither lapses." Money empty says "Spending fills in as you log fill-ups and services."

Selection rules: the chosen car stays chosen across every room and after reload; numbers never change units on their own; the site's music bar and install banner stay hidden while a form is open on a phone.

## 5. Data, in and out, edges

Save: a car kept ten years with weekly fills is about 520 fill-ups, 40 services and 200 photos. Rows are small; photos must go to artifact upload so a state save stays small. Saves are per action, not autosave. When the server is busy, the form keeps its values and says "Not saved yet, try again".

| In / out path | Round-trip test |
|---|---|
| Fuelly and Drivvo CSV in | 500 fill-ups import with odometer and volume intact; economy matches the source app |
| Service record PDF out | opens on a phone; every entry and receipt photo present |
| Fill-ups, services, trips and expenses as CSV | re-import gives the same totals |
| Renewals and appointments as .ics | dates appear in Google Calendar and Apple Calendar |
| Receipt and odometer photos | upload, list, open, delete; another account gets 404 |

| Job | Edge case | Test or reason |
|---|---|---|
| Fill-up | odometer lower than the last fill | refused in words, not saved |
| Fill-up | a missed fill (gap) | owner marks "missed a fill", economy skips that tank |
| Fill-up | electric car charging | kWh as the unit, cost per distance still works |
| Service | odometer rolled over or replaced cluster | odometer offset field on the car |
| Code | code not in the table | "not in our list", no severity |
| VIN | 2-wheeler or pre-1981 VIN | partial decode said as partial |
| Renewal | lease ends by mileage before date | whichever comes first drives the status |
| Any | a second account reads the first's car by id | refused, tested |

## Build plan

1. Owner picks the identity, and lens-status is corrected to `product`.
2. Honesty and safety first: the OBD pairing wording, drop `maintenanceSchedule` from the UI, the unknown-code severity and the mechanic line, the recall limit line, rename History, remove the bench (with its public VIN publish), the feed button.
3. One store per thing: documents into renewals, one economy function with partial fills and units, one cost-per-mile, edits that follow the mirrored expense, the purchase date on the car.
4. Photos through artifact upload, with a one-time move of stored data URIs.
5. Rooms in the chosen identity: Garage, Fuel, Service, Paperwork, Money, Light on, VIN check. Replace the 11 `prompt()` dialogs with forms.
6. Ins and outs: CSV import from Fuelly and Drivvo, PDF and CSV export, .ics.
7. Builder walk on a phone at a real pump, then a role walk as a household manager with two cars over a simulated year.

Reuse: the 24 garage actions, `service-reminders`, `predictive-maintenance`, renewals with mileage caps, NHTSA vPIC and recalls, the shared Nominatim door, the cascade delete, `calendarDateOrNull` and the finite-input guards, ChartKit for the compare view.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
