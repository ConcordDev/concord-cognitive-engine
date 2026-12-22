# Restaurant — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** run a small restaurant from the pass: cost every plate, order from par, prep for tonight's book, schedule the line, seat bookings and walk-ins on one floor plan, and keep your own restaurant page and its reviews honest.

## 0. Intake

Lenses merged in: none whole. Restaurant is a new app split out of `food` on the owner's decision (Dec 17); the merge map already counts it (+1). It gets a new home route, `/lenses/restaurant`, and calls the `food` domain's actions directly, so no domain is deleted and no new server domain is needed. Do not name a server domain `restaurant`: `server/lib/restaurant.js` is Concordia's restaurant minigame, a different thing.

The Dec 17 Food walk (`docs/lens-dossiers/food-walk.md`) backs the split: every home "new" form was a restaurant form, the Kitchen and Ops tabs were entirely back of house, and the restaurant tool that worked best (plate costing) had no home-cook use.

| Part of `food` | Actions | Keep / merge / move / drop |
|---|---|---|
| Costing: `costPlate`, `menuAnalysis`, `pourCost`, `scaleRecipe` (shared with Food for batch sizes) | 4 | **Keep.** `menuAnalysis` ranks by margin only; menu engineering needs sales counts (new) |
| Buying and stock: `generatePo`, `spoilageCheck` | 2 | **Keep**, reading one inventory store (today the Kitchen `InventoryItem` records and the artifact `inventory` list are separate) |
| Prep: `generatePrepList`, `prep-list-save`, `prep-list-get`, `prep-list-toggle-task` | 4 | **Keep.** The saved list and its ticks already survive reload |
| Waste: `wasteReport`, `waste-log-add`, `waste-log-list`, `waste-log-delete` | 4 | **Keep and merge:** the report must read the log (see below) |
| Floor: `floorplan-table-*` (4), `floorplan-waitlist-*` (3) | 7 | **Keep** as the host stand |
| Kitchen and Ops tabs (generic `Menu`, `InventoryItem`, `Booking`, `Batch`, `Shift` records; `FoodKitchenWorkbench` Kitchen views, `FoodActionPanel`) | UI | **Merge** into the server stores above. `Shift` keeps scheduling here; punches and pay go to HR (The Punch Clock already owns hourly pay and overtime) |
| Listing: `biz-create`, `biz-detail`, `biz-delete`, `photo-add`, `photo-list` | 5 | **Keep** as the restaurant's own public page, with photos through the platform upload |
| Reviews: `review-create`, `review-list`, `review-delete`, `review-vote` | 4 | **Keep**, verified visits only, with an owner reply (new) |
| Bookings: `reservation-create`, `-list`, `-cancel`, `waitlist-join`, `-status`, `-leave` | 6 | **Keep and rewire** so the restaurant's book holds them |
| Directory: `biz-list`, `biz-search`, `biz-map`, `top-restaurants`, `cuisine-facets`, `food-discover-dashboard` | 6 | **Drop from the shelf.** It ranks whatever users typed in. `biz-map`'s map is reused on the restaurant page |
| Diner extras: `collection-*` (5), `checkin`, `checkin-history`, `tip-add`, `tip-list` | 9 | **Move** collections to Atlas saved lists; **drop** check-ins and tips (count inflation, no owner use) |
| `BreweryPanel` (Open Brewery DB via `live_breweries`) | UI | **Not Restaurant.** Offer it to Atlas as a place layer (proposal), else drop |

By my count Restaurant takes 21 back-of-house actions (20 plus the shared `scaleRecipe`) and 30 from the Yelp-style part; the Food sheet said 16 and 30. `grep -c 'registerLensAction' server/domains/food.js` gives 84.

**Where reviews and reservations go: Restaurant.** A booking only means something if the restaurant sees it, and today it doesn't: `reservation-create` saves the booking under the diner alone and marks it "confirmed" with nobody at the restaurant accepting it. Reviews without an owner who can answer them, and without proof of a visit, are a Yelp clone with no honest data. Atlas already says in its sheet that it won't do business ratings, and Social is posts and threads, not a booking book. So the restaurant owns its page, its book and its reviews. Diners reach them through that restaurant's public page (the way a Resy or OpenTable booking link works), their saved lists of places go to Atlas, and their upcoming tables export to Calendar.

**Fix before ship:**
- **Diner bookings never reach the restaurant.** `reservation-create` (food.js:1464) stores the booking under the diner's id with status "confirmed"; the host's Bookings tab reads a separate generic `Booking` store. The diner form fixes party size at 2 and takes the date from a browser prompt, and it clears any error instead of showing it (`YelpDiscoverPanel.tsx:142–148`). One book, a date picker, a party size, and "requested" until the restaurant accepts.
- **Invented numbers on the Kitchen dashboard.** Revenue is covers times a hard-coded $42 ticket (`FoodKitchenWorkbench.tsx:586`), Covers Forecast defaults to 120 (:608), labour uses $15 an hour when the rate is blank (:421, :599), and a menu item's popularity defaults to 50 (:415). Show "not set" and ask for the real figure.
- **Owners can review their own restaurant and erase other people's reviews.** `review-create` has no owner check; `biz-delete` (:1267) deletes every review, photo and tip and leaves bookings orphaned. Anyone can create a listing for a real restaurant and becomes its "Owner" with no claim step.
- **Diners' user ids leak.** `photo-list` (:1358) and `tip-list` (:1376) return raw rows with `userId`, unlike `biz-detail`, which presents them.
- **Photos are any URL.** `photo-add` stores whatever string it gets and shows it to everyone. Photos go through `POST /api/artifact/upload` (type and size checks, owned record).
- **The Waste button reports 0 kg after waste is logged.** Ops calls `wasteReport` with no list, and the report reads `cost/quantity/category` while `waste-log-add` writes `estimatedCostImpact/qty` with no category. With mixed units the UI shows "undefined kg" (FIX-food-004).
- **Success on failure.** `pourCost` returns `ok:true` with `result.error` when nothing matches (food.js:523). `costPlate` marks an item with no menu price "on-target" at 0%.
- **Made-up waits.** The host waitlist quotes position × 10 minutes and the diner waitlist 12 minutes a party; neither knows table turns. Two waitlists that never see each other.
- **Not menu engineering.** `menuAnalysis` has no sales counts, so it can't place a dish as a star, plowhorse, puzzle or dog.
- **No allergen declaration on dishes** and no temperature log. A guest-facing menu must name allergens.
- **Probe data shown to everyone:** "PR2FOOD-REST-1101 probe" in the restaurant finder (walk S17).
- **Misleading labels:** Ops buttons show raw action names ("costPlate"); DM and Publish sit beside Scale with the same weight (walk S18).

Duplicates: two booking stores (`Booking` records and `reservation-*`), two waitlists, two waste stores, two inventory stores, recipes with menu prices living in the home recipe store.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Owner-chef | MarketMan, meez | Cost a dish and price it | New dish, supplier prices | Dish priced near the target food cost | Cost per line with yield; price at target; re-costed when a supplier price changes |
| Kitchen manager | MarketMan | Order from par | Sunday count | Tuesday's delivery covers the week | PO per supplier from count against par, rounded to the case; receiving updates stock and cost |
| Sous chef | Toast, meez | Run the morning prep | Tonight's book says 80 covers | Line set by 4 pm | Prep list scaled to covers, by station; ticks survive reload |
| Owner | 7shifts | Write next week's schedule | Who can work when | Every station covered, labour cost known | Week grid by station and daypart; labour % against sales the owner enters |
| Host | OpenTable for restaurants, Resy OS | Run the book and the door | Friday 7 pm, a line of walk-ins | Everyone seated, no table booked twice | One book and one waitlist on the floor plan; double booking refused |
| Owner | Google Business Profile, Yelp for Business | Keep the page right and answer reviews | Hours change; a two-star review | Guests see the right hours; the reviewer gets a reply | Page updated signed out; reply shows under the review |
| Bar manager | BevSpot | Price a drink | New cocktail | Pour cost on target | `pourCost` per drink |
| Guest | Resy, OpenTable app | Book a table at this restaurant | The restaurant's page | A table that the restaurant accepted | Booking appears in the host's book; the guest sees "accepted" |

Real devices: a tablet at the pass with wet hands (big targets, nothing small near the edge); a laptop in the office at night for costing, ordering and the schedule; the host's phone or tablet at the door.

Won't do: take card payments, run a POS, hold deposits or charge no-show fees, or run payroll (payments wait on money work; hours and pay live in HR); rank restaurants in a public directory; certify food safety ("this log is your record; your health inspector has the final say"); delivery ordering.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Cost · plate | Plate costing | Must | cost per unit, yield %, portion, target % | none | `costPlate` + yield (new) | 6 oz salmon at $14/lb, 85% yield costs $6.18 |
| Cost · menu | Menu engineering | Must | sales count, margin, quadrant | none | `menuAnalysis` + sales counts (new) | 4 dishes (40/40/10/10 sold, $12/$6/$12/$6 margin) land star, plowhorse, puzzle, dog |
| Cost · bar | Pour cost | Expected | cost per oz, pour, price | none | `pourCost` | 1.5 oz at $1.00/oz sold at $9 is 16.67% |
| Buy · order | PO from par | Must | count, par, supplier, case size | none | `generatePo` + case rounding (new) | 2 on hand, par 10, case of 6 orders 2 cases |
| Buy · receive | Receive a delivery | Must | received quantity, new price | none | **new** `po-receive` | a price rise re-costs every dish that uses it |
| Stock · count | Inventory count | Must | by storage area, value | none | one inventory store | count saves; value equals quantity × cost |
| Prep · list | Prep list from covers | Must | station, par, tick | none | `generatePrepList`, `prep-list-*` | ticks survive reload (existing test) |
| Waste · log | Waste log and report | Must | reason, cost, unit | none | `waste-log-*`, `wasteReport` on the same log | 2 kg logged spoilage shows in the report |
| Safety · allergens | Allergens on every dish | Must | FDA's 9 major allergens; EU 14 as a setting | none | **new** | a dish with sesame shows sesame on the guest page |
| Safety · temps | Temperature log | Expected | walk-in, reach-ins, hot hold | FDA Food Code (41 °F cold, 135 °F hot hold) | **new** | 45 °F walk-in reading is flagged |
| Staff · schedule | Week schedule | Must | station, daypart, copy last week | none | `Shift` moved to a server store; rates from HR | 3 shifts × 8 h at $18 = $432; 18% of $2,400 sales |
| Floor · tables | Floor plan | Must | tables, seats, sections, status | none | `floorplan-table-*` | a seated table shows occupied for everyone on shift |
| Floor · book | One reservation book | Must | date picker, party size, table, notes, covers per slot | none | `reservation-*` rewired, `Booking` merged | a guest's booking shows in the host's book; a second booking on that table and time is refused |
| Floor · walk-ins | One waitlist | Must | party, phone, wait quoted by the host | none | `floorplan-waitlist-*` and `waitlist-*` on one list | a guest who joins online shows on the host's list |
| Page · listing | Restaurant page | Must | hours, address, map, menu with allergens, uploaded photos | none | `biz-create`, `biz-detail`, `photo-add` via upload | page opens signed out with today's hours |
| Page · reviews | Reviews and replies | Must | verified visit, owner reply, no self-review | none | `review-*`, **new** `review-reply` | the owner's own review is refused; a reply shows under its review |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and every sheet in this PR: not The Stall's market chalkboard, not The Bench's lab glass, not The Cork Wall's columns, not Food's Recipe Tin.

**A. The Pass (recommended).** The steel shelf between the kitchen and the dining room at 7 pm: white subway tile behind the line, an aluminium ticket rail above the pass, thermal tickets clipped along it, a Sharpie on a string, and the order spike at the end where finished tickets go. Every open thing in the restaurant is a ticket on the rail: tonight's bookings, a purchase order waiting for its delivery, the morning prep list, a review waiting for a reply.
- **Signature: the spike.** A ticket comes off the rail and drops onto the spike only when the server confirms it is done: the party is seated, the delivery is received, the last prep task is ticked, the reply is posted. The spike's stack is the shift's record; lift it to read the night back. Nothing moves by drag, and nothing spikes on a click alone.
- **Palette family:** subway-tile white, grout grey, rail aluminium, thermal-ticket white, Sharpie black, black range steel for dark mode; **allergen purple** (the deep purple a commercial kitchen keeps for the tools it must not mix up, the one colour every cook is trained to stop and look at) as the only action colour. Allergens themselves are named in words with an icon, never by colour alone.
- **Type:** Antonio for station names, ticket headers and room titles (condensed, like the bold header on a kitchen ticket), Host Grotesk for controls, Google Sans Code for costs, counts, times and table numbers.
- **Check at pitch:** nearest neighbours are The Cork Wall (cards that move), Fashion's The Cleaner's Rail (tagged items on a rail) and The Bench (white and steel). Keep the rail a straight bar with clipped paper tickets and no columns, keep steel as background only with no glass or green, and keep the purple deeper and redder than Messages' tube violet and bluer than Council's curtain plum.

**B. The Book.** The host stand's leather reservation book: pencil entries by the half hour, a floor chart taped inside the cover, the night's covers totted up in the margin. Signature: a pencilled booking inks in when the restaurant accepts it, and is ruled through when the party is seated. Strong for the front of the house; risk: thin for costing and ordering, and paper-and-ink sits near Chambers and The Almanac.

**C. The Walk-In.** The walk-in cooler: a stainless door with a temperature log on a clipboard, speed racks, deli containers labelled on masking tape, coloured day dots by weekday. Signature: a day dot sticks on a container when stock is received or prep is logged, and is crossed out when it passes its use-by. Risk: stainless and white sit on The Bench, and seven day-dot colours fight the one-action-colour rule.

## 4. First ten minutes and defaults

First open: "Name your restaurant and how many seats it has." Then three buttons: **Cost a dish**, **Set up the floor**, **Add a supplier**. No forecast, ticket average or hourly rate is filled in for the owner.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Cost a dish | dish name typed | portion, price, target 30% (editable) | Menu & Costs | first ingredient line |
| Set up the floor | "Main room" | tables by seats | Floor | the first table |
| Add a supplier | name typed | case sizes per item | Ordering | first item |
| New booking | guest name | party size, date picker | The book, tonight | the booking, table picker open |
| Write the schedule | "Week of <date>" | copy last week offered | Schedule | Monday |

Empty states: the pass with no tickets says "Bookings, orders and prep lists clip here as they come in." The dashboard says "Enter last week's sales to see food and labour cost" instead of a number. The restaurant page stays private until the owner presses **Publish page**, which shows the page and asks first.

## 5. Data, in and out, edges

| In / out path | Round-trip test |
|---|---|
| Item sales CSV in (Toast or Square export) | counts land on the right dishes for menu engineering |
| Supplier price list CSV in | prices update and dishes re-cost |
| Reservations CSV in (OpenTable or Resy export) | future bookings land in the book, none doubled |
| PO out as PDF and email text (the owner sends it) | totals match the PO |
| Prep list and menu with allergens out as print | prints on a letter sheet and a ticket width |
| Schedule out as .ics and PDF | staff see shifts in their own calendar |
| Guest's booking out as .ics to Calendar | time and place right in the guest's zone |

| Job | Edge case | Test or reason |
|---|---|---|
| Cost | case of six #10 cans priced per case, recipe in ounces | pack conversion stated; refuses a unit it can't convert |
| Order | supplier changes case size | PO shows the change before it goes out |
| Book | party of 9, largest table seats 8 | offers joined tables; never seats over capacity |
| Book | booking made in another time zone | stored in the restaurant's zone, shown in both |
| Schedule | shift that crosses midnight | hours counted right (11 pm to 2 am is 3 h) |
| Reviews | review with no seated visit | refused with the reason |
| Temps | reading typed in °C | converted and shown in both |

## Build plan

1. Owner picks the identity and confirms reviews and reservations live here.
2. Make `/lenses/restaurant` (thin page, `LensShell`), move the Kitchen and Ops views and the restaurant part of Discover across, and redirect Food's old restaurant tabs. No domain deleted.
3. Honesty fixes: invented dashboard numbers, `pourCost` and `costPlate` failures, id leaks in `photo-list` and `tip-list`, self-review, `biz-delete` wiping reviews, the probe record, plain button labels.
4. One store each for inventory, bookings, waitlist, waste and menu items; the waste report reads the log.
5. Backend first for the new pieces: yield, case rounding, `po-receive`, sales counts, allergens, temperature log, `review-reply`, verified visits, a listing claim step, uploads for photos.
6. Rooms: The Pass (today), Menu & Costs, Ordering, Prep, Floor, Schedule, Page.
7. Builder walk on a tablet at the pass and a phone at the door, then a role walk as an owner-chef running a Friday from the morning count to the last table.

Reuse: `costPlate`, `pourCost`, `generatePo`, `generatePrepList` with its saved lists, `floorplan-*`, `biz-*` and `review-*`, `RestaurantMap` for the page's map, the Ops plate-cost result card (the walk found it correct and clear), HR's punch clock and pay, Calendar for .ics, Atlas saved lists for diners.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
