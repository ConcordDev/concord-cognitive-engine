# Travel — The Steamer Trunk dossier

## 1. Identity and approved look

Travel is **The Steamer Trunk**: khaki canvas, cognac straps, brass hardware,
cream label paper, and deco jade as the sole primary action colour. The look
was approved by Ramaj on 2026-12-22 at 17:23 ET from
`~/workspace/lens-redesign/travel/concept-steamertrunk.webp` and
`~/workspace/lens-redesign/travel/APPROVED-LOOK.md`. The concept is a layout
target only; its invented traveller, destination, dates and bookings are not
data and are not reproduced.

Signature moment: a cream booking label pastes onto the trunk lid, slightly
askew, **only after the server saves a confirmed booking with its confirmation
code**. A failed save pastes nothing. A needs-confirmation booking is shown as
an unpasted dashed label outline, so one booking has exactly one state.

Rooms, once each: **Trips · Days · Bookings · Papers · Pack · Budget · Know
before you go**.

## 2. Product job and standalone use

A traveller who has never heard of Concord can use Travel as the record of a
trip booked elsewhere: create the trip, paste confirmations, plan each day,
gather papers, pack, compare a self-set plan with recorded booked costs, and
record entry/health facts they checked with source and date. It is useful
without any other lens. Calendar transfer and the downloaded trip file are
extras, not prerequisites.

Concord **never sells tickets** in this lens. There are no fares, prices to
buy, buy/book-now buttons, checkout, deposits, payment fields, price-watch
buy/wait guidance, or supplier contact. Costs are operator records of bookings
made elsewhere.

## 3. Data model, provenance, and legacy preservation

The redesign adds `trunk-*` macros in `server/domains/travel.js` on top of the
existing travel stores rather than replacing them:

- existing `trips`, `itinerary`, `bookings`, `budgets`, `checklists`, and
  `travelDocs` records read through the trunk board;
- a per-user trunk document holds only settings, companions, sourced notes,
  Calendar link receipts, and audit space;
- legacy bookings with a confirmation code read as confirmed/label pasted;
  legacy bookings without a code read as needs-confirmation; legacy rows are
  marked `legacy: true` in the board payload;
- old TripIt/Hopper-style panels remain in `components/travel/` unmounted and
  marked do-not-rewire in the route shell; their records are preserved even
  where their surfaces are unsurfaced below.

Every number is either an operator record or a stated derivation: trip
duration from dates, day pins from trip-day order, aggregate counts from the
selected trip's bookings, planned budget from entered categories, recorded
booked total from booking costs, remaining as planned minus recorded, and
bookings without cost counted separately rather than silently zero-filled.
Currency is an operator-chosen 3-letter code; unset shows amounts with no
code and never assumes locale or destination currency.

## 4. Honesty, privacy, and safety boundaries

- Confirmed requires a confirmation code. Same from/to direction for
  flight/rail/car is refused. Editing a booking moves its state in place;
  confirming does not duplicate it.
- Card/payment fields are never read or stored by booking save/import.
- Deleting a booking deletes only the Concord record/label; copy states the
  real provider booking is untouched.
- Paper numbers are returned and exported only masked as `•••last4`; the full
  number is not present in board/export payloads. Gathering a paper records
  the operator's claim; it does not verify the document.
- Papers missing are derived and named: passport absent, insurance absent,
  and each needs-confirmation booking. Expiry is expired / expiring-soon
  within 180 days / valid / none from the recorded expiry date.
- Pack suggestions are labelled suggestions and are never auto-added; counts
  reconcile as done of total from checklist records.
- Know-before-you-go facts require source and checked date. Unsourced entry,
  visa, or health claims are refused; copy tells the traveller to re-check
  official guidance. This is a record, not advice.
- Offline carry is the downloaded export file. No saved-on-device, sync,
  updated, or offline-app-availability claim is made without a mechanism.
- Companions aggregate only roles that exist; no empty Children/Guests rows.
  Companions are not notified by Calendar transfer or by this lens.
- Cross-user isolation is pinned: another user's board is empty and booking
  into another user's trip is refused.

## 5. Ecosystem connections

Counted connection: **Calendar**. “Add trip to Calendar” calls the existing
`calendar.events-create` dispatch with a trip block, stores the returned event
id, and dedupes on repeat send. If dispatch is absent or does not confirm,
the result is explicitly record-only and no calendar claim is made.

Link-only, labelled and not counted: Atlas places and Messages. Day pins are
a schematic numbering of itinerary columns, not a drawn/live map. Files on
the traveller's computer are served by the verified export download rather
than a Concord Files transfer.

Export is JSON with provenance and offline note, masked paper numbers, trip,
bookings, days, papers/missing, pack, budget, companions by role, and sourced
notes. Booking import accepts JSON rows or CSV with a header in the UI;
server import dedupes by type/from/to/date/confirmation code and names
rejected rows. Confirmed import rows require a code.

## 6. Unsurfaced and unbuilt, named

Unsurfaced with records preserved: price watches and buy/wait guidance;
flight/hotel search and fares; inbox/Gmail sync; loyalty accounts/points;
places and place reviews/ratings directory; feed; saved places; trip sharing;
live flight status; weather forecasts; country/visa/currency external lookup
claims unless a sourced, dated feed is wired; currency conversion rates;
drawn map/geocoding surface; jet-lag and generated packing/budget calculators
as advice-like outputs.

Held shared items: manifest label/tier/icon and any Home/menu change are held
for the Home pass; no shared menu, top bar, Home, manifest, or shared hooks
were touched. No new font was added. The approved concept picture binary is
not in the repo; a later PR should include it or reference the approved-looks
package/Mac zip (`concept-steamertrunk.webp`) per Claude's rule.

Unbuilt product depth for later: signed-out/public trip page, photo/document
uploads with verification, companion invitations/permissions, supplier or
companion messaging, drawn map with real place pins, sourced live status/
weather/entry-rule feeds, fuller CSV mappings, and multi-traveller paper
tracking.

## 7. Verification

Pins-first server honesty suite:
`server/tests/travel-trunk-honesty.test.js` — 9 tests covering trip/date and
isolation, label paste/refusal/one-state, day pins, masked papers/missing/
expiry/export secrecy, pack suggestions/counts, budget/currency/basis,
sourced notes/companions, Calendar dedupe/absent-dispatch honesty,
export/import dedupe/rejection, and legacy read-through.

Frontend suite: `concord-frontend/tests/travel-trunk.test.tsx` — confirmed
label vs unpasted needs-confirmation, no buy action, rooms, day pins, masked
papers, unadded suggestions, budget basis/no-currency, sourced notes, and
booking-code/inbox-sync copy.

Live proof is recorded in `~/workspace/lens-redesign/OVERNIGHT-QUEUE-LOG.md`
with exact walk/test counts, screenshot paths, base/head, and held items.
Readiness remains **Not ready** until a later push choice after Home/stack
clears, Ramaj merges/deploys, and an independent live second walk passes on
desktop and fresh-load 390px.

## 8. Product Standard classification

Classification: **standalone record product, money off**. It satisfies the
Product Standard shape for a record lens: one identity, rooms once, sole
action colour, honest empty states, server-confirmed signature moment,
traceable derivations, provenance on export, named unsurfaced substrate, and
no invented external facts. It is not a booking engine, travel agency, fare
search, document verifier, or advice service, and it must not be described as
one. Final classification for release remains **Not ready** pending merge,
deploy, and independent live proof as stated above.
