# Events — product sheet

> **Superseded (2026-12-25).** Events is now the Box Office. The screens and components named below are
> gone. What exists today, and what became of each action, is in
> [`docs/lens-dossiers/events.md`](../lens-dossiers/events.md). The rest is history.

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** put on an event people actually come to: a public page guests can RSVP to signed out, tickets with real codes, a guest list you can seat and message, a run of show, a budget, and a door you can check people in at from your phone.

## 0. Intake

Events is a standalone app (no row in `docs/SUPER_APPS_MERGE_MAP.md`, no `events-folds.md`, no walk dossier). Lenses merged in: `events` only. Nothing in the map sends pieces here or takes pieces from here. The engine in `server/domains/events.js` is real and broad; what it lacks is the other half of every event app, the guest: today nobody but the host can register for an event.

| Domain / surface | Actions | Keep / merge / move / drop |
|---|---|---|
| events, core: `event-create`, `event-list`, `event-detail`, `event-update`, `event-delete`, `events-dashboard` | 6 | **Keep as the one store** (`STATE.eventsLens.events`, per user) |
| events, planning: `task-add`/`toggle`/`delete`, `vendor-add`/`remove` | 5 | Keep as the Back office checklist and vendors; add `vendor-update` (today it is delete and re-add) |
| events, ticketing: `tier-create`/`list`/`update`/`delete`, `register-attendee`, `registration-list`, `registration-cancel` | 7 | **Keep, and open registration to guests** (see Fix before ship) |
| events, public page: `publish-page`, `public-page` | 2 | Keep; served at `/e/<slug>` through `/api/public-share/event/:id` and `PublicShareView` |
| events, seating: `table-add`/`move`/`remove`, `seat-assign`/`unassign`, `floor-plan` | 6 | Keep as the Floor room |
| events, budget: `budget-line-add`/`update`/`delete`, `budget-summary` | 4 | Keep as the Back office budget |
| events, agenda: `agenda-item-add`/`update`/`delete`, `agenda-timeline` | 4 | Keep as Run of show |
| events, door: `check-in`, `check-in-undo`, `check-in-status` | 3 | Keep as the Door; add camera QR and staff access |
| events, messages: `blast-send`, `blast-list`, `blast-delete` | 3 | Keep; sends from the host's own linked Gmail and records "not sent" honestly |
| events, tour calculators: `advanceSheet`, `techRiderMatch`, `settlementCalc`, `budgetReconcile` | 4 | Keep in EventOps' Production tab as **Show settlement**, off the first screen, for concert-type events only. `budgetReconcile` drops: the Budget room's line items already do it |
| `server.js` `register("events", "list"/"recent"/"log"/"paginated")` | 4 | **Not this app.** These are the platform's system event log (`STATE.logs`). They leave with `event-timeline` to the platform page the Calendar sheet names. Rename the domain string (for example `system_events`) so `events.list` can never mean two things |
| `EventsWorkbench` tabs Venues, Vendors, Guests, Run of show, Budget, Tickets on `useLensData('events', 'Venue' / 'Vendor' / 'Guest' / 'RunOfShow' / 'Budget' / 'TicketTier')` | 0 | **Drop.** A second, flat store beside the event's own collections. Venues become saved venues (`venue-*`, to build, small) |
| `NasaEarthEvents` (NASA EONET wildfires, storms, volcanoes) on the Earth tab | 0 | **Move to Earth.** A disaster feed is not a guest list; the Earth sheet does not list EONET yet |
| `EventPlanner`, `EventOps`, `OperationsStorePanel`, `OperationsBudgetPanel` | 0 | Merge into the rooms below; EventOps is the best of them |

Total: 48 actions counted by the sort (44 `registerLensAction("events"` plus the 4 platform log macros, which are not this app's). **Count:** unchanged. Events stays one app (#44 on the shelf).

**Fix before ship:**
- **RSVP spends real coin.** `EventsWorkbench.handleRSVP` posts to `/api/economy/transfer` (`to: 'platform'`, the tier price) **before** `register-attendee` runs. If registration then fails (for example `email: currentUser?.email || ''` is empty and the server refuses), the money has moved and no ticket exists. Remove the transfer. Payments wait on money work; a priced ticket shows its price and "pay the organiser" until then.
- **RSVP posts for you.** The same handler posts "I'm attending ..." to Social (`/api/social/post`) and writes a Calendar event, without asking, and swallows both failures. Drop the post; offer "Add to my calendar" as a button.
- **No guest can RSVP.** `register-attendee` finds the event through `findEvent`, which only searches the caller's own events, so only the host can add registrations. The public page says "Registration for this event is handled by the organiser, contact them directly". The workbench's RSVP button registers the host at their own event. A public registration action is the core missing piece.
- **"Paid" when nothing was paid.** Each registration stores `amountPaid: tier.price * qty` and `registration-list` sums it as `revenue`; no money moved. Rename to amount due and label totals "ticket value, not collected".
- **Public page numbers.** `public-page` computes `remaining: Math.max(0, quantity - sold)`, so an uncapped tier reads "0 left" there (the FIX-events-006 fix in `tier-list` never reached it). It also shows the attendee count to anyone with the link; make that the host's choice, off by default.
- **Sale windows are decoration.** `saleStart` and `saleEnd` are stored on every tier and never checked by `register-attendee`.
- **Weak tickets, no QR.** Ticket codes are `TKT-` plus 6 characters from `Math.random()`; there is no QR anywhere and check-in is a typed code. `events.md` marks "Check-in / QR scanning" done. Use `crypto.randomBytes` codes, a QR on the ticket, and a camera scan.
- **No door staff.** Every action is owner-only, so a volunteer at the door must use the host's account. Add event staff with a check-in-only role.
- **Refusals ignored.** `EventPlanner` calls `event-create`, `task-add`, `vendor-add` and the rest without reading `ok`, clears the form on a refusal and drops the past-date warning `event-create` returns.
- **Messages without an opt-out.** `blast-send` mails every registrant from the host's Gmail with no unsubscribe line and no cap per event. Add an opt-out footer, honour it, and cap sends per day. Keep showing "not sent" when Gmail isn't linked (today the result is `ok: true` with `status: "not_sent"`; the UI must show the status, not a green tick).
- **Dates without a time zone.** `date` is a free 30-character string; a 7 pm start means a different hour for every guest. Store start, end and the venue's time zone.
- **Shared chrome in the body.** `page.tsx` mounts `NorthStarFrame`, `DepthBadge`, `RealtimeDataPanel`, `LiveIndicator` and `DTUExportButton` inside the lens. The playbook's first rule forbids it.

Duplicates: two event lists (STATE events and generic `Event` artifacts, partly rewired), two vendor lists, two ticket tier stores, two budgets, two planner consoles (`EventPlanner` and `EventOps`), and `events.*` shared with the platform log.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Community host | Luma, Partiful, Meetup | Put a free event online and get RSVPs | An idea and a date | 40 people RSVP from a link in a group chat | Public page opens signed out; guest RSVPs with name and email; host sees them live |
| Community host | Luma | Remind people the day before | RSVPs in | Fewer no-shows | A message reaches every registrant's inbox from the host's Gmail, with an opt-out that works |
| Guest | Luma, Eventbrite ticket email | RSVP and get in | Sees the link | Ticket in their inbox, event in their calendar | Confirmation email with code and QR; .ics opens in Google or Apple Calendar |
| Wedding or party planner | Zola, Joy, The Knot | Run the guest list | 150 names in a spreadsheet | Every guest answered, meal choice known, seated | CSV import; RSVP with plus-one and meal choice; seating chart prints |
| Wedding or party planner | Zola, a planner's binder | Keep the day on schedule and budget | Vendors booked | The day runs to the minute, the bill is known | Run of show printed for vendors; budget shows planned against actual |
| Conference organiser | Eventbrite, Cvent | Sell tiers and run an agenda | Venue holds 300 | 300 registered, no overbooking, sessions known | Capacity enforced across tiers; agenda with tracks; attendee CSV for badges |
| Door volunteer | Eventbrite Organizer app | Check people in fast | Line at the door, host's phone elsewhere | Everyone in, no one twice | Own account with check-in only; camera scan; "already checked in at 7:41 pm" |
| Tour manager or promoter | Prism.fm, Master Tour | Advance a show and settle the night | A confirmed date | Venue has the advance; the band is paid the right split | Advance sheet PDF; rider match; settlement matches a hand check |

Real devices and outside services: a phone camera at the door (owner tests with 20 printed and on-screen QR codes, in dim light); the host's linked Gmail for confirmations and messages (owner tests delivery and opt-out); a printer for the seating chart, run of show and guest list; a laptop for planning.

Won't do, said in the app: take payment for tickets or hold deposits (money work is off; a priced ticket says "pay the organiser"); resale or transfer marketplaces; reserved seating by section and row for venues with seat maps (later); SMS (email only); collect anything sensitive about guests beyond name, email and the host's own questions.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Create · basics | New event | Must | name, type, start and end with time zone, venue (saved or typed), cover image, visibility, capacity | six event types with sensible defaults | `event-create`, `event-update` (**add** start, end, time zone, cover) | 7 pm in New York shows 4 pm to a guest in Los Angeles |
| Create · tickets | Ticket types | Must | name, price shown (not charged), quantity or uncapped, sale window, description, perks, hidden or visible | one free "General admission" type on every new event | `tier-*` | uncapped tier never reads "0 left"; closed window refuses |
| Share · page | Public event page | Must | headline, blurb, cover, map link, show or hide the count, unpublish | none | `publish-page`, `public-page` | opens signed out; private event refuses to publish |
| Share · RSVP | Guest registers from the page | Must | name, email, ticket type, quantity, plus-one, the host's questions (meal, dietary needs), waitlist when full | none | **to build:** `public-register`, `public-cancel`, `waitlist-*` | 41st RSVP on a 40 cap joins the waitlist; same email twice is one guest |
| Share · ticket | Confirmation | Must | email with code, QR and .ics; cancel link | email template | **to build:** confirmation via the host's Gmail, crypto code, QR render | email arrives; QR scans; .ics opens in Google Calendar |
| Guests · list | Guest list | Must | search, filter by ticket and answer, edit, cancel, export CSV, import CSV | none | `registration-*` (**add** import, export, edit) | 150-row Zola export imports; export re-imports with no changes |
| Guests · message | Messages to guests | Must | subject, body, segment (all, checked in, not, waitlist), send now, opt-out footer | reminder and "venue changed" templates | `blast-*` (**add** opt-out, cap) | opted-out guest is skipped and the result says so |
| Door · check in | Check-in | Must | camera scan, typed code, search by name, undo, live count, works offline then syncs | none | `check-in`, `check-in-undo`, `check-in-status` (**add** camera, offline queue) | two phones scan the same ticket: second says when it was used |
| Door · staff | Staff access | Must | invite by username, roles: co-host, door (check-in only), remove | none | **to build:** `event-staff-*` | door role can check in, cannot read emails or message guests |
| Plan · floor | Seating chart | Must | tables (round, long, square), capacity, drag, seat a guest from the list, print | none | `table-*`, `seat-*`, `floor-plan` | moving a guest never leaves them at two tables |
| Plan · day | Run of show | Must | day, start, length, track, owner, notes, print for vendors | wedding and conference starter rows | `agenda-*` | end times add up across midnight |
| Plan · money | Budget | Must | lines by category, planned, actual, paid flag, totals | wedding and conference categories | `budget-*` | totals match a hand sum |
| Plan · work | Tasks and vendors | Expected | due dates, vendor contact, cost, booked, edit | wedding checklist template | `task-*`, `vendor-*` (**add** `vendor-update`) | vendor cost rolls into the budget |
| Tour · settle | Advance, rider, settlement | Expected | as in EventOps' Production tab | none | `advanceSheet`, `techRiderMatch`, `settlementCalc` | settlement matches a worked door-split example |
| Calendar | Add to calendar | Must | .ics for guests; host's event written to Calendar | none | Calendar's events and ICS export | .ics round-trips through Calendar import |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and every sheet in this PR: not The Stall's market, not The Pass's thermal tickets and order spike, not The Steamer Trunk's pasted labels, not The Almanac's RSVP dots, not The Meeting Hall's curtain and ballot box.

**A. The Box Office (recommended).** A small theatre's box office window on opening night: nickel-plated speaking grille in the glass, a roll of admit-one tickets on the counter, a will-call drawer of envelopes filed by surname, a terrazzo lobby floor, and the changeable-letter board above the window. It fits every role: the host sells and gives out tickets, the planner keeps the will-call drawer (the guest list), the door tears stubs.
- **Signature: the stub tears.** When `check-in` returns ok, that guest's ticket tears along its perforation and the stub drops into the stub box beside the window; the box's count is the server's `checkedInCount`. A refused scan ("already checked in at 7:41 pm") never tears. `check-in-undo` tapes the stub back. When a registration is confirmed, a new ticket is pulled off the roll with its real code printed on it; nothing comes off the roll before the server answers.
- **Palette family:** box-office glass, nickel grille, terrazzo grey with flecks, black enamel counter, admit-one ticket stock; **ticket aqua** (the pale blue-green of a classic roll ticket) is the only action colour.
- **Type:** Limelight for event names and room titles (theatre display lettering, large sizes only), Hind for controls, Syne Mono for ticket codes, counts and times.
- **Rooms:** Lobby (your events), Box office (tickets and the public page), Will call (guests), Door, Floor, Run of show, Back office (budget, tasks, vendors), Show settlement.
- **Check at pitch:** aqua against Projects' signal teal, Fitness's platform turquoise and Travel's deco jade (keep it pale and paper-like, printed on ticket stock, never a saturated dark teal); the torn stub against The Pass's spike (Events tears a perforated admit-one, never a thermal ticket, never a spike) and Daily's direction C scrapbook stubs; the letter board against Game Design's direction B marquee (letters are set only when `publish-page` returns ok, no chasing bulbs).

**B. The Name-Badge Table.** A conference registration table: lanyards in a tray, alphabetised badge boxes, a printed attendee list with a highlighter. Signature: a badge slides out of its box and onto a lanyard when check-in is confirmed. Risk: a card that changes state on arrival sits near The Punch Clock's punch, and it reads cold for weddings and parties.

**C. The Festival Gate.** Steel barriers, Tyvek wristbands in bright colours, a hand clicker counter. Signature: a wristband snaps closed around the guest's name when check-in is confirmed and the clicker ticks. Strong on a phone at a loud door, but neon on black is the platform's old look and it fights the quieter planner jobs.

## 4. First ten minutes and defaults

First open: "What are you putting on?" with tiles for Meetup or party, Wedding, Conference, Show. The pick sets the event type, the starter tasks, the budget categories and the run-of-show rows. Then the new event opens on the Box office with one free "General admission" ticket, visibility private, and a single next step: **Preview the public page**. Nothing is published until the host says so.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| New event | typed; never "Untitled event 2" | from the tile; private | Lobby, top | the event, Box office open |
| New ticket type | "General admission" first, then typed | free, uncapped, on sale now | Box office | the ticket, price field |
| Add a guest (host) | name typed | first ticket type | Will call, sorted by surname | the guest, answers open |
| Guest RSVP (public) | the guest's name | the ticket they chose | Will call, marked "new" for the host | nothing on the host's screen moves |
| New table | "Table 1", "Table 2" | round, 8 seats | Floor, next free spot in a grid (not a random scatter) | the table |
| New run-of-show row | typed | 30 minutes after the last row | Run of show, in time order | the row, title field |
| New message | "Reminder: <event> tomorrow" | all registrants | Messages, draft | the body field |

Empty states: Will call with no guests says "Share the public page or import a guest list." The Door before the event says "Doors open <time>. Scan a ticket or search a name." Floor with no tables says "Add a table, then drag guests onto it." The public page with no tickets says "Registration opens soon."

Selection rules: the open event stays open across rooms. At the Door the camera never stops for a new RSVP, a toast or a message; the last result stays on screen until the next scan. The site's music bar and install banner stay hidden in the Door room.

## 5. Data, in and out, edges

Save: a large event is a 2,000-person conference with 2,000 registrations and a few hundred check-ins in the first hour, all inside one user's array in `STATE.eventsLens`. Every write calls the debounced whole-state save. Measure the save size of one such event and the check-in request rate against the server's admission limits before the Door ships; queue check-ins on the phone and send them in small batches when the server is busy, saying "3 check-ins waiting to sync". Public RSVPs are writes from anonymous traffic, which `public-page` deliberately avoided: rate-limit per IP and per event, cap the request size, and refuse when the event is full or the sale window is shut. Events saved by the old version (no start, end or time zone) load with the date as an all-day start and a note asking for the time.

| In / out path | Round-trip test |
|---|---|
| Guest list in from CSV (Zola, Eventbrite, a spreadsheet) | 150 rows with plus-ones and meal choices import; names with accents survive |
| Guest list out as CSV | export, re-import into a copy of the event, no differences |
| Public page link | opens signed out on a phone; RSVP lands in Will call |
| Confirmation email with QR | QR on the phone screen scans at the Door |
| .ics for guests | opens in Google Calendar and Apple Calendar at the right local time |
| Seating chart, run of show and guest list print | prints on letter and A4 without cut-off rows |
| Messages | arrive from the host's Gmail; the opt-out link stops the next one |

| Job | Edge case | Test or reason |
|---|---|---|
| RSVP | two guests take the last seat at once | one gets the seat, the other joins the waitlist |
| RSVP | same email registers twice | one guest, quantity updated, host told |
| RSVP | sale window closed or event cancelled | page says so; nothing is written |
| Door | phone offline in a basement venue | check-ins queue and sync; duplicates resolved by first scan time |
| Door | screenshot of someone else's QR | second use shows the first use's time and name |
| Door | volunteer tries to read guest emails | refused for the door role |
| Messages | Gmail not linked | "Not sent: link Gmail, or copy these addresses", never a green tick |
| Floor | table shrunk below its seated guests | refused in words |
| Time | event crosses midnight or a clock change | end time and run of show stay right |
| Privacy | a second account reads the guest list | refused; test both ways |

## Build plan

1. Owner picks the identity, and confirms the money stance: priced tickets are shown, never charged, until money work.
2. Safety first: remove the coin transfer and the automatic Social post from RSVP; rename `amountPaid` to amount due; fix the public page's "0 left"; enforce sale windows; crypto ticket codes.
3. One store: retire the six generic `useLensData` types and `EventPlanner`; thin mount with no shared chrome; move EONET to Earth; rename the platform log domain away from `events`.
4. Guests: `public-register`, `public-cancel`, waitlist, host's questions, confirmation email with QR and .ics, CSV in and out.
5. Door: `event-staff-*` roles, camera scan with a typed-code fallback, offline queue, live count.
6. Rooms in the chosen identity; start, end and time zone on every event; opt-out and cap on messages.
7. Builder walk at 390 px at a real door and at 1280 px for planning; then a role walk as a meetup host with ten real RSVPs and as a wedding planner importing a guest list and seating it.

Reuse: the 44 event actions and their tests (`events-*-domain-parity`, `events-seat-assign`, `events-visibility-003`, depth `events-behavior`), EventOps' tabs, `tier-list`'s uncapped logic, `blast-send`'s honest Gmail path, the `/e/<slug>` route and `PublicShareView`, Calendar's ICS export.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
