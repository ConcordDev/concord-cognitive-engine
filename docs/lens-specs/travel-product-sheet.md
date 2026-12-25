# Travel — product sheet

> **Superseded (2026-12-25).** Travel is now the Steamer Trunk. The screens and components named below are
> gone. What exists today, and what became of each action, is in
> [`docs/lens-dossiers/travel.md`](../lens-dossiers/travel.md). The rest is history.

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** plan a trip day by day on a map, get every booking into one timeline, plan it with the people you travel with, and carry it with you, without Concord ever selling you a ticket.

## 0. Intake

Lenses merged in: none. `travel` is a standalone app. It has no row in `docs/SUPER_APPS_MERGE_MAP.md`, and nothing in the map sends pieces to it or takes pieces from it. It is not the Concordia fast-travel system (`lib/world-lens/`), which stays where it is.

Actions: 60 in `server/domains/travel.js` plus 2 shared (`live_zippopotam` in `civic-data-apis.js`, `live_nps_parks` in `key-required-live.js`). The capability map says 49 + 2; it was written before inbox sync, attachments and loyalty were added.

| Area | Actions | Keep / merge / move / drop |
|---|---|---|
| Trips | 5 (`trip-create`, `-list`, `-update`, `-delete`, `-detail`) | Keep as the core |
| Itinerary | 7 (`itinerary-add`, `-list`, `-update`, `-delete`, `-geocode`, `-map`, `-agenda`) | Keep; geocode on save instead of a button per stop |
| Bookings | 5 (`booking-add`, `-list`, `-delete`, `booking-import`, `inbox-sync`) | Keep; add `booking-update`, times, time zones and a currency |
| Sharing | 3 (`trip-share`, `-unshare`, `-shared-list`) | Keep, but rebuild the access check (see Fix before ship) |
| Documents | 6 (`travel-doc-add`, `-list`, four `travel-doc-attachment-*`) | Keep; mask numbers, move files to the platform upload path |
| Loyalty | 6 (`loyalty-account-*`, `loyalty-points-log-*`) | Keep as part of the Papers room |
| Packing | 3 (`checklist-add`, `-list`, `-toggle`) | Keep; seed from `packingList` |
| Budget | 3 (`budget-set`, `budget-summary`, `budget-breakdown`) | Keep set and breakdown; drop `budget-summary` from the UI (superseded) |
| Live data | 4 (`weather-forecast`, `flight-status`, `flight-search`, `hotel-search`) | Keep weather, flight status and lodging nearby; **drop the "Search" tab** for `flight-search` (it lists random planes in the air) |
| Reference | 3 (`country-info`, `currency-convert`, `feed`) + 2 shared | Keep country and currency after a source swap; drop the ZIP lookup and the feed button from the UI; keep parks for road trippers |
| Quick tools | 4 (`tripBudget`, `packingList`, `jetlagCalc`, `visaCheck`) | Fold into the trip (packing seed, jet lag on the flight, entry rules in Know before you go); drop the standalone tab and its Publish button |
| Places | 6 (`place-add`, `-list`, `-detail`, `-review`, `-save`, `-delete`) | Keep saved places, private to the user; **public reviews: owner picks** drop, or move with Food's proposed Restaurant reviews |
| Price watch | 4 (`price-watch-*`) | Keep, renamed "My price log" |
| Dashboard | 1 (`travel-dashboard`) | Keep after the fix below; show it once |

No backend domain is deleted. Count change to the merge map: none.

**Fix before ship:**
- **Everyone's bookings in one number.** `travel-dashboard` adds up `s.bookings.values()` for every user (`travel.js` ~line 1167) and shows it as "Total booked" twice, in the page header and in `TravelTripsSection`. It must sum only the caller's trips.
- **Sharing doesn't work and asks for raw ids.** `trip-share` takes any string as a "user id" with no check that the account exists. A collaborator sees the trip under "Shared with you", but every trip action (`itinerary-list`, `booking-list`, `budget-breakdown`, ...) looks the trip up by the caller's own id through `findTrip`, so the workspace opens to "trip not found". The "editor" role does nothing. The shared list shows the owner's raw user id.
- **Confirmation codes leave the app.** `travelTripReport.ts` puts every booking's confirmation code and the trip notes into the DTU body and the Thread draft (platform `x` by default). A code plus a surname is enough to change or cancel many bookings. Codes and document numbers never go into anything that can be posted.
- **Wrong visa answer.** `visaCheck` files US, Canada and Mexico under "usmca-bilateral" and says a Mexican passport needs no visa for the US for up to 180 days. USMCA is a trade agreement; Mexican citizens need a US visa and a visa or eTA for Canada (outside fact, not from the code). A US passport to the US also returns "usmca-bilateral", and a missing passport defaults to "US". Entry rules must show the official source or say "unknown".
- **Retired sources.** `country-info` and `feed` call restcountries.com v3.1, which the repo itself records as deprecated (`server/lib/public-data-sources.js:165`); both fail on every call (honestly). `currency-convert` and `budget-breakdown` call exchangerate.host, which has needed an access key since 2023 (outside fact); convert fails honestly, but `budget-breakdown` drops the conversion silently because `fxError` is only set in the catch. The platform already has keyless paths: the mledoze countries dataset and Frankfurter (`server/lib/market-feed-sources.js`). The "ECB-backed" label is wrong today.
- **Saved places are public.** Places live in one global table. `place-list` returns every user's places with their address and `addedBy` user id. Saving "Grandma's house, 12 Elm St" publishes it. Places must be private by default.
- **Passport numbers and scans in plain state.** `travel-doc-add` stores the full document number, and attachments store base64 files up to 5 MB inside `STATE.travelLens`, saved with every debounce. Show only the last four digits, keep numbers out of every export and share, and move files to `POST /api/artifact/upload`.
- **Labels that oversell.** "Price watch" gives Hopper-style buy or wait advice from prices the user typed in. "Search" lists airborne planes by ICAO prefix. `flight-status` needs the ICAO callsign (UAL837), not the number on the ticket (UA837), and answers ok "not_airborne" for a flight that doesn't exist. `tripBudget` ignores the destination ($50, $150 or $400 a day for anywhere) and Quick Tools can publish that as a public "Travel guide".
- **Typed coordinates.** Weather and lodging ask for latitude and longitude by hand.
- **Operator words shown to users.** `ParksPanel` tells the traveller to "Set NPS_API_KEY in .env".
- **Money assumed USD.** Bookings have no currency; `budget-breakdown` hard-codes "USD".
- **Smaller:** `loyalty-account-update` accepts any `tripId` without an ownership check; `hotel-search` and `country-info` use bare `fetch` with no timeout; `NorthStarFrame` sits in the lens body (playbook rule 1).

Duplicates: two dashboard strips; `visaCheck` mounted in Quick Tools and in `TripPlannerPanel`; `budget-summary` beside `budget-breakdown`; `trip-detail` rebuilt in the client from four other calls; the packing calculator beside the trip's packing list. `docs/lens-specs/travel.md` claims "~95% of Google Travel/TripIt"; that is a self-grade and is replaced by the stage 8 walk.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Trip planner | Wanderlog | Plan a five-day city trip | A destination, dates, ideas in screenshots | Arrives knowing each day's plan | Each day's stops in order on a map with walking or driving distance; edits keep after reload |
| Trip planner | Wanderlog | Plan with friends | Three friends in a group chat | Everyone works from one plan | A friend added by username opens the trip and adds a stop; the owner sees it |
| Travel companion | Wanderlog, TripIt | Follow a trip someone shared | A share from the planner | Shows up at the right place and time | Sees days, map and bookings, never the owner's documents, loyalty numbers or codes unless the owner allows |
| Frequent traveller | TripIt | Get every booking into one timeline | Five confirmation emails | One timeline: flight, hotel, car | Pasted or Gmail-synced emails become bookings with date, time and zone; wrong fields can be fixed |
| Frequent traveller | TripIt, Flighty | Check a flight on the day | Leaving for the airport | Leaves at the right time | Status by the ticket's flight number, with the source and what it can't show (delays, gates) |
| Frequent traveller | TripIt | Keep papers valid | Passport, insurance, visa | Not turned away at check-in | Passport flagged when it expires within six months of the trip's end; files open on the phone |
| Road tripper | Roadtrippers | Plan a drive with stops | Start, end, three days | Drive days that fit, stops in the phone's maps | Road distance and drive time per day from a real router; stops open in phone maps |
| Anyone | Google Travel | Know before you go | A destination | Packs right, carries the right money, knows entry rules | Forecast for trip dates, a dated currency rate with its source, entry rules with an official link |
| Anyone | TripIt | Take the plan along | Trip planned | The plan in their calendar and in hand | `.ics` opens in Google and Apple Calendar at the right local times; a printable itinerary |

Real devices and outside services: a phone at 390 px in an airport (weak wifi, roaming off); a laptop to plan; a connected Gmail account for inbox sync (owner); Google Calendar and Apple Calendar for `.ics` (owner); a real flight on the day for status (owner).

Won't do: book or pay for flights, hotels or cars, or show live fares and room prices. That needs licensed GDS and hotel contracts and the money work, so **payments wait**; the app says "Book with the airline or hotel, then paste or sync the confirmation here." No live delay or gate alerts (no free source; the status card says so). No visa decisions; entry rules point to the official government page.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Plan · start | Trip | Must | name, destination, dates, travellers, notes; edit and delete | none | `trip-create`, `trip-update`, `trip-delete` | inverted dates refused, nothing written |
| Plan · days | Day-by-day plan | Must | stop with day, time, place, note, category; reorder within a day, drag to another day, unscheduled tray | none | `itinerary-*`, `itinerary-agenda`; order field **to build** | drag to day 3 keeps after reload |
| Plan · map | Map of a day | Must | pins in day order, day filter, geocode on save with a pick list when ambiguous | none | `itinerary-geocode`, `itinerary-map` | "Paris" offers France and Texas |
| Road · route | Road distance and drive time | Expected | per day, mode (drive, walk) | none | **to build** (OSRM), straight-line `routeKm` today | 3-stop day matches a router by hand |
| Share · invite | Share by username | Must | viewer or editor, remove, who's on it | none | `trip-share` with an account check and access helper **to build** | a viewer can read days, can't edit, can't see documents |
| Bookings · import | Paste or sync confirmations | Must | review parsed fields before saving, fix any field | none | `booking-import`, `inbox-sync`, `booking-update` **to build** | an airline email lands with code, date and cost |
| Bookings · times | Time and zone | Must | depart and arrive local times with IANA zone, currency | none | **to build** on bookings | a JFK to LHR overnight flight shows both local times |
| Day of · flight | Flight status | Must | ticket number to callsign, position, on ground or airborne, source, limits | airline IATA to ICAO table | `flight-status` | UA837 finds UAL837 |
| Papers · docs | Documents with expiry | Must | kind, masked number, expiry, files; six-month passport check against the trip | none | `travel-doc-*` | passport expiring mid-trip warns |
| Papers · loyalty | Loyalty programs | Expected | program, tier, points log | none | `loyalty-*` | balance = sum of the log |
| Know · weather | Forecast for trip dates | Must | from the trip's geocoded destination, 16-day window said plainly | none | `weather-forecast`, trip geocode **to build** | a trip 30 days out says when the forecast opens |
| Know · money | Currency | Must | rate with date and source; budget totals in a second currency | none | `currency-convert`, `budget-breakdown` on Frankfurter | totals convert or say why not |
| Know · entry | Entry rules | Must | known arrangements, otherwise "unknown" with the official link | official link per country | `visaCheck` fixed | MX passport to US says a visa is needed |
| Pack | Packing list | Must | add, tick, remove, seed by climate and purpose | starter lists | `checklist-*`, `packingList` | seeded list survives reload |
| Budget | Planned vs booked | Must | categories, booked by type, over-budget flag | none | `budget-set`, `budget-breakdown` | 2 bookings roll into their categories |
| Out · calendar | `.ics` export | Must | all stops and bookings with zones | none | reuse calendar `ical-export` | imports into Google Calendar at local times |
| Out · print | Printable itinerary | Expected | days, bookings, no codes unless chosen | none | **to build** | prints on letter and A4 |
| Saved places | Private wish list | Expected | add, save, note, add to a day | none | `place-*` made private | another account can't list them |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and this PR: not The Departure Board's split-flap terminal (Operations), not The Flag Line's topo map (Earth), not The Star Chart's atlas, not The Almanac (Calendar).

**A. The Steamer Trunk (recommended).** An old steamer trunk covered in hotel and airline luggage labels: canvas and cognac leather straps, brass corners, cream label paper, one deco jade. Every trip is a trunk; every booking is a label on it.
- **Signature: the label goes on.** When the server saves a booking (`booking-add`, `booking-import` or `inbox-sync` returns it), a luggage label for it (airline, hotel, rail, car) is pasted onto the trip's trunk, a little askew, and stays. When `trip-list` first reports a trip as past, the trip becomes a label on the lid of your Trips shelf. A failed or pending save pastes nothing.
- **Palette family:** trunk canvas khaki, cognac leather, brass for corner hardware only, cream label paper, deco jade as the only action colour.
- **Type:** Poiret One for trip names and label titles (large sizes only), Be Vietnam Pro for controls, Cousine for times, flight numbers, codes and amounts (a typewriter-width mono, like a printed ticket).
- **Check at pitch:** jade against Projects' signal teal and Education's lamp green (keep it a milky stone green, lighter than both); the signature is a pasted paper label, never an inked stamp, so it stays clear of The Recipe Tin, The Stall and The Auction House; no flaps anywhere. Fashion's direction B (The Suitcase, stickers on a lid) sits close; if the owner picks it for Fashion, one of the two changes.

**B. The Passport.** Each trip is a visa page; an entry stamp lands when the first day of the trip starts. Risk: an inked stamp sits next to three claimed stamp signatures, and passport art can read as an official document.

**C. The Road Atlas.** A spiral-bound road atlas with the route traced in highlighter when the router returns. Strong for road trippers, thin for flyers, close to The Flag Line's maps, and highlighter yellow belongs to The Notebook.

## 4. First ten minutes and defaults

First open: "Where are you going?" with a place field and dates, and a second button, **Paste a booking email**. Below them, one line: "Concord doesn't sell tickets. Book anywhere, then bring the confirmation here." No sample trip; the Trips shelf says what to do.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| New trip | "<Place>, <Month Year>" | dates from the form, 1 traveller | Trips shelf, opened | Day 1 |
| New stop | typed | activity, on the selected day at the end | Days, pinned on the map after geocode | the stop |
| Paste a booking | from the parse | the parsed type | its date in Days and in Bookings | the review form |
| Share | username typed | viewer | Share list | the person's row |
| New document | kind picked | passport by default, number masked | Papers | expiry field |

Empty states: Days with no stops says "Add a place, or paste a booking and it lands on its day." Bookings empty says "Paste a confirmation or connect Gmail." Weather beyond 16 days says "The forecast opens on <date>." Entry rules unknown says "Concord doesn't know this pair. Check <official site>."

Selection rules: the selected day drives the list and the map together; the map never re-zooms after the user pans; the open trip stays open across rooms.

## 5. Data, in and out, edges

Save: a large trip is about 150 stops, 30 bookings and 20 checklist items, a few hundred KB. Files are the heavy part and move to artifact upload. Old trips without collaborators, currency or times load with defaults and a visible "assumed USD" on old bookings.

| In / out path | Round-trip test |
|---|---|
| Pasted confirmation email in | airline, hotel and rental emails parse; two flights in one email both land |
| Gmail sync in | resync imports nothing twice (`sourceMessageId`) |
| `.ics` out | opens in Google and Apple Calendar at local times |
| Printable itinerary out | no confirmation codes or document numbers unless ticked |
| Shared trip | a viewer on a second account sees days, map, bookings without codes |
| Stop out to phone maps | opens the coordinates in the phone's maps app |
| Ticket PDF in and out | uploads, downloads byte for byte |

| Job | Edge case | Test or reason |
|---|---|---|
| Bookings | overnight flight across the date line | both local dates right |
| Bookings | email date "12 May 2027" (day first) | parsed, not dropped; today only ISO and "May 12, 2027" parse |
| Bookings | cost in euros | stored as EUR, converted only for totals |
| Share | removed collaborator still has the tab open | next call refused, view says so |
| Share | another account guesses a trip id | refused, nothing returned |
| Map | ambiguous place name | pick list, never a silent first hit |
| Weather | trip more than 16 days away | says when it opens |
| Flight | OpenSky daily allowance used up (inference: anonymous access is rate-limited) | says "status unavailable", not "not airborne" |
| Offline | no signal at the gate | last loaded trip readable; edits wait and say so |

## Build plan

1. Owner picks the identity and decides public place reviews (drop, or move with Food's Restaurant reviews).
2. Safety and honesty fixes from Intake: dashboard sum, codes out of reports and drafts, visa table, private places, masked document numbers, honest labels, operator text.
3. Sharing done right: one access helper used by every trip-scoped action, share by username with an account check, viewer by default, documents and loyalty never shared.
4. Swap sources to the platform's keyless paths (mledoze countries, Frankfurter); geocode the trip's destination once and feed weather, lodging and the map from it.
5. Bookings with times, zones, currency and `booking-update`; flight number to callsign.
6. Rooms: Trips, Days (list and map side by side), Bookings, Papers (documents and loyalty), Pack, Budget, Know before you go. Remove `NorthStarFrame`, the second dashboard, the Search tab, the ZIP panel, the feed button and Quick Tools' Publish.
7. Ways out: `.ics`, printable itinerary, stop to phone maps. Then road routing (Expected).
8. Builder walk on a phone and a laptop, then a role walk as a planner sharing a trip with a friend on a second account.

Reuse: travel's 60 actions; `parseBookingEmail` and `inbox-sync` on `connector-client`; `MapView` (MapLibre); `nominatimSearch`; `openMeteoJson`; Calendar's `ical-export` (`server/domains/calendar.js:93`) and `TimezoneTools` for zones and jet lag; the countries path in `public-data-sources.js`; Frankfurter in `market-feed-sources.js`; artifact upload for files; `travelTripReport` without codes.

Overlap: Calendar is real overlap. Trips leave as `.ics` through Calendar's exporter and time zones reuse its tools; no merge. Sky and Earth have no real overlap in code; Earth's field-trip routes (`fieldtrip-*`, desert `route*`) serve outdoor field work and stay there.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
