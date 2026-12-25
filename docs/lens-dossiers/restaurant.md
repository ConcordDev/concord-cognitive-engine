# Restaurant — The Pass

## 1. Identity
Approved look 2026-12-22 17:17 ET (identity A, picked 17:16):
subway-tile workspace, aluminium ticket rail with thermal tickets,
order spike at the rail end, sole deep allergen-purple action.
Rooms once: Pass · Menu & Costs · Ordering · Prep · Floor ·
Schedule · Page. No masthead, one ticket search, no LIVE/sync
copy, no green ticks beside the purple. Distinct from Fitness
(rubber/oak/steel) and Daily (cloth/paper). New app split out of
Food per `docs/lens-specs/restaurant-product-sheet.md`; route
`/lenses/restaurant` calls food-domain `pass-*` actions — no new
server domain named restaurant (`server/lib/restaurant.js` is
Concordia's minigame). Fonts: Antonio and Host Grotesk. Look tokens
live in `components/restaurant/pass/pass.module.css`.

The Pass room runs the service rather than pointing at other rooms.
Tickets carry their own work (accept a booking at a table that fits,
tick prep, see the cost against the price). The Next bar names one
thing to do, from `pass/night.ts#nextUp`: people due first, then
people waiting on an answer, then the kitchen. The Night draws every
table's evening against the clock and the covers sitting down each
half hour, and answers "have you got a table for four at eight?" with
a table or the nearest times. All of it is worked out from the same
records the server holds, and the server still checks every booking.

## 2. Substrate
One operator document per user in food lens state
(`restaurantPass`): settings (name, operator-chosen currency,
target food cost, hours, address, cuisine, published, entered
sales + basis), dishes with ingredient lines, tables, bookings,
waitlist, suppliers, stock, purchase orders, prep lists, shifts,
reviews, temperature log, waste log, audit trail. Derived on
read: plate cost (qty × cost/unit ÷ yield), food-cost % vs
target, suggested price at target, menu-engineering quadrant
from recorded sales + margin medians, stock flags
(expired/use-soon/below-par/stale-count), tonight covers/tables/
tickets, labour cost/% from entered rates and sales, waste
totals per unit, review average from verified visits only.
Legacy Food records (floorplan tables, diner reservations, owned
business page, old reviews) import explicitly once with dedupe;
originals untouched. Export JSON (everything, provenance) and
CSV (menu costs); import bookings/dishes/stock from JSON or CSV
with dedupe and named rejections.

## 3. Honesty rules
- No payments, deposits, POS, delivery ordering. Payment/card/
  deposit fields are never read or stored.
- Bookings are requested until the operator accepts; seating
  requires acceptance; double-booking a table at a date/time and
  oversize parties are refused with reasons. Covers count
  accepted+seated only; requested covers shown separately.
  Floor count, seats and statuses read the same records as the
  header — they reconcile by construction.
- A ticket spikes only on server-confirmed completion: party
  seated (or waitlist seated), delivery received in full, last
  prep task ticked, owner reply posted. Never on click/drag.
- Purchase orders are drafts from counted stock vs par, rounded
  up to whole cases. "Recorded as sent" is the operator's own
  record; Concord does not contact suppliers and says so.
  Receiving updates stock quantity, count date, expiry and cost;
  over-receiving is refused. Re-priced ingredients re-cost
  dishes on next read.
- Plate cost is unknown when any line lacks quantity/cost or the
  dish lacks a price — never 0% or "on-target" (the legacy
  `costPlate` failure). Currency is operator-chosen; unset shows
  amounts without a code, never a locale guess.
- Allergens are an operator declaration in words with a marker:
  declared list, none-declared, or unknown. No allergen-free
  claim can be recorded; cross-contact is never guaranteed and
  guests are told to ask the kitchen. Nutrition requires its
  source or is refused.
- Reviews are own-page only, one per completed booking, with the
  verified-visit basis stated. Imported/Google ratings are never
  claimed; a supplied source field is discarded. Legacy reviews
  stay labelled unverified and out of the average. No rating is
  shown when none exist.
- A walk-in seated at a table takes that table and joins the covers,
  as a booking marked `walk-in`; a table that is taken or too small is
  refused.
- Waitlist waits are only what the host quoted; no position ×
  minutes invention. Prep quantities scale per-cover × covers
  with the formula shown; one prep state feeds rail and room.
- Shifts are recorded time; labour cost/% only from entered
  rates and entered sales with basis, withheld while any shift
  lacks a rate. Not payroll; no pay sent; no hours-law claim.
- Temperature log flags against FDA Food Code reference points
  (41 °F cold / 135 °F hot hold) and states it is the operator's
  record, not certification — the inspector has the final say.
- Stock counts go stale after 7 days and are labelled; expiry
  states derive from recorded dates. Waste totals per unit,
  never mixed. Per-user isolation; audit trail of recorded
  actions including spikes.

## 4. Ecosystem
Calendar: accepted booking transfers via existing
`calendar.events-create` dispatch, deduped per booking, verified
server-confirmed or honest record-only, at the restaurant's own clock
time for as long as the settings hold a table. Cancelling, by either
side, takes it off again. Bookings, orders and dishes are on Concord's
work threads (`restaurant.booking`, `.order`, `.dish`) for the person
and their agent alike. HR Punch Clock and Food Counter are link-only and
labelled as such — shifts and home-cooking records are not sent
automatically. Guest table requests from the Page preview land
in the same book as requested.

## 5. Unsurfaced (named, records preserved)
Legacy Yelp-style directory (`biz-list/search/map`,
`top-restaurants`, `cuisine-facets`, discover dashboard),
tips, check-ins, collections, photo-by-URL, review votes,
diner waitlist family, brewery finder, and the old
Kitchen/Ops workbench invented-figure surfaces (hard-coded
ticket average, covers forecast, default labour rate/popularity)
are not rewired into The Pass; their records remain in food
state and the operator-relevant ones import explicitly.
`costPlate`/`menuAnalysis`/`generatePo`/`generatePrepList`/
`wasteReport`/`pourCost` artifact macros remain for Food; The
Pass reads its own operator records so counts reconcile.

## 6. Held for Home/PR pass
Manifest entry for `/lenses/restaurant` (label/tier/icon, shared
file untouched per Claude scope); concept picture inclusion in
PR (binary; reference approved-looks package/Mac zip —
`concept-pass.webp`); Food page footer `RestaurantTools`
now links here and keeps the older tools folded for records
already made with them; any shared menu/top/Home
change. Built since: the page guests open signed out
(`?at=<pageId>`), table requests, cancelling and visit reviews from
a guest's own account, copy-last-week, and a sample restaurant to
work before signing up (`pass-sample`, never saved). Unbuilt: photo
uploads, staff roles beyond the operator account, supplier and guest
messaging, and till or supplier-price file formats beyond the
generic row import.

## 7. Proof
Server: `restaurant-pass-honesty`, `-service` and `-sample` tests,
and the Restaurant cases in `handoff-passports.test.js`. Frontend:
`restaurant-pass.test.tsx`. Walked by hand in a real browser on
desktop and phone (2026-12-24): empty start to a full service,
publishing, a visitor without an account, a second account booking,
being seated and reviewing, the reply, export, and a reload. Not yet
walked on the live site.

## 8. Product Standard
Stands alone as a small-restaurant pass: cost every plate with
yield and allergens declared, order from par and receive
deliveries into stock, prep scaled to tonight's book, run one
booking book and floor plan with no table booked twice,
schedule the line with honest labour figures, and keep an
own-page menu and verified-visit reviews. Every number traces
to an operator record or a stated calculation; missing inputs
read unknown; nothing is paid, sent, rated or certified by
implication.
