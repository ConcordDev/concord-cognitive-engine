# Lens dossier — Real Estate

## 1. Purpose
A property workspace in four views: home search with a map and
inspector, comparable-market analysis, an agent desk (pipeline,
rentals, showings, transactions), and an in-world property
market tied to Concordia buildings. Listings, tours and notes
are the user's real persistent records (data tier "Live").

## 2. Layout map
- **Search** — map + listings panel ("+ " add, filters,
  Information density), Saved homes, Tours, Saved-search Alerts,
  Open houses, Agents, Pre-approval, Bounds, NL search, a "W"
  button opening the Real Estate Workbench side sheet
  (Mortgage / Afford / Rent vs Buy / Saved calculators), a live
  home-value feed panel, and a floating "Search homes" button.
- **Comps** — CMA panel (Generate CMA once comps are tracked),
  side-by-side compare, AVM estimate, home-value feed.
- **Desk** — stat row (Listings, Avg Price, Pending Offers,
  Active $), sub-tabs Dashboard / Listings / Transactions / CMA /
  Rentals / Investing / Showings, Recent Listings, Active
  Transactions, Neighborhood Stats (Census ACS lookup), and
  three top controls: Actions (Domain Actions panel: Cap Rate
  Calc, Cash Flow Analysis, CMA Generate, Closing Timeline,
  Vacancy Report), Calculator (Investment Calculator), New
  Record (the New Listing editor modal).
- **World** — Marketplace, My buildings (owned in-world
  buildings with List for sale / Lease out), Rentals (landlord
  and tenant sides), inside the wider marketplace workspace nav.

## 3. Data
Server domain `realestate`. Per-user records: listings,
saved homes, tours, alerts, transactions, rentals, and in-world
buildings (owned assets from the Concordia worlds). Reference
data: Census ACS neighborhood stats and a state home-value feed
(ingested as public DTUs on demand). The Investment Calculator
and Workbench calculators are pure local computation over typed
inputs.

## 4. Core actions
- Search and save homes, schedule tours, set alerts — present
  (empty on the walked accounts; not exercised end-to-end).
- Run a CMA / AVM estimate — present as tools (gated on tracked
  listings for CMA).
- Manage the desk pipeline — WORKING surfaces (Dashboard,
  Listings, Transactions, Rentals, Showings); the New Listing
  editor opens with a full form.
- Calculate an investment or mortgage — WORKING (both
  calculators compute live from inputs; walked values agreed
  with hand arithmetic).
- List or lease an in-world building — present on My buildings
  (3 buildings on the walked account).

## 5. Check specs
CS-realestate-fix-realestate-005 (Escape on Desk surfaces +
Workbench) · CS-realestate-fix-realestate-006 (390×844 tabs/FAB)
· CS-realestate-fix-realestate-011 (contrast + navigation watch).
Sibling specs from earlier passes ride the sweep record.

## 6. Known gaps
- FIX-realestate-005 was real: the Domain Actions panel, the
  New Listing editor, the Investment Calculator and the
  Workbench sheet had NO Escape handling (walked: Escape ×2
  closed nothing). Fixed in the slice-3 stack (one Desk keydown
  effect, innermost-first; a Workbench effect), awaiting deploy
  + re-walk. The ticket's focus-ring leg was not reproduced on
  the measured control (the shell skip link carries a strong
  double ring).
- FIX-realestate-011's dim-text leg does not reproduce by either
  method (visual read + computed styles: content text ≥ 5.9:1;
  only decorative separators sit at 2.6:1), and no unprompted
  navigation occurred in a four-minute watch. The sweep's
  one-time navigation to /lenses/aviation stands as an
  unreproduced sighting.
- At 390×844 the lens's own four view tabs all fit; the clipped
  "World" of the sweep report is the shared shell lens-nav
  strip (clipped at rest, scrollable — the fleet-wide form).
- FIX-realestate-003 and -004 are blank rows in the fix list
  (no title, repro or expected); NOTE dispositions on this
  whole-lens walk.
- Sighting: the shell's floating "Expand Guide" button covers
  the first letter of the home-value feed's status line at
  desktop width ("othing ingested yet…").

## 7. Redesign notes
- Four views split one workflow (find → compare → transact →
  own) across two vocabularies: the Desk calls its records
  listings/transactions while World speaks of buildings and
  leases for what can be the same property.
- The Workbench hides behind a single-letter "W" button — the
  lens's richest calculators are its least discoverable surface.
  No visual decisions recorded here — look and feel are the
  founder's.


## 8. Estate Agent Window (approved 2026-12-22, Tier 2 build)
Rooms Places · Listings · Viewings · Offers · Documents in one tab strip,
dark bottle-green shopfront mullions, cream cards with brass clips, slate
ink, coral sole action (Book a viewing / Confirm in Calendar). Money off:
transactions not open, no prices surfaced (window macros strip legacy price
fields; place-record/import never store a price), offers are recorded
drafts with no amount and `sent:false` (external submission/outcome only as
a user-recorded fact with source+date), Wallet payments not open.
One recorded viewing state: requested → Calendar `events-create` confirm →
booked with event id; confirm failure leaves the request unbooked; cancel
recorded (Calendar event removal stays the user's, and the UI says so).
Counts reconcile by recorded area, showing X of Y with search/filter/sort;
stale = source/check older than a stated 30 days; freshness only from
recorded source/check timestamps. Photos/floor plans only from recorded
URLs, honest missing states otherwise. Documents gathered/missing name
their listing; presence only from document records, contents unverified.
Import dedupes by source ref/address+source and reports rejected rows.
Honesty fixes: AVM requires a stated $/sqft basis, estimate-only/not an
appraisal, no invented rent; pre-approval arithmetic is estimate-only with
no lender decision, no assumed rate, no invented expiry; closing timeline
needs a stated contract date and labels template offsets; agent rating and
message delivery are never invented (recorded-only, delivered:false);
dashboard unread count is null (read state untracked); search parser drops
the school-proxy tag. Unsurfaced: valuation/comps/yield/mortgage-approval
tools, agent messaging, neighbourhood demographics, in-world trading,
old search/comps/desk/world panels (unmounted, do not rewire while money
is off). Earth link opens the environment lens; address handoff is not
wired on this base and the UI says so. Product Standard classification:
real workspace over user records; not ready until merge/deploy plus an
independent live second walk (desktop + true 390px).
