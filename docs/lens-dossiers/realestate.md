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


## 8. Estate Agent Window (approved 2026-12-22; asking price and payment calculator approved 2026-12-24)
Server: `server/lib/estate-window.js`. Screen: `components/realestate/AgentWindow.tsx`
and `components/realestate/window/` (one file per room, colours in `window.module.css`).
The page's own actions; the older search, valuation, comps, desk and world panels
stay unmounted while money is off.

- **Off:** buying, paying, sending an offer. An offer is a tick list with notes. No
  amount is kept, `sent` is always false, and "sent" or "heard back" is only a note of
  what the person did elsewhere, with who and when. Concord contacts nobody.
- **Listings:** a home needs only an address. Asking price is what the person typed or
  imported; a new price goes into `priceHistory` and the card says how far it moved.
  Photos are private uploads, checked to belong to the person. No photo shows the door number.
- **Monthly cost:** one set of loan numbers per person (`loan-save`), run through the
  existing mortgage calculator for every home. Nothing is assumed: property tax,
  insurance, fees or mortgage insurance left blank are named as not counted, the figure
  reads "From", and Compare names a lowest cost only when every home counted the same things.
- **Compare:** up to four homes on the same loan, with what the person thought of each.
- **Places:** an address goes to OpenStreetMap only when the person asks for a pin
  (`place-find`, through the shared one-a-second lookup). The matched address is shown, and
  changing the home's address drops the pin.
- **Viewings:** planned here, put in Calendar by its own action, and taken out again when
  cancelled. If Calendar refuses, the viewing is kept here and the page says so.
- **Documents:** private files or links per home; deleting a home deletes its files.
- **Left out on purpose:** school ratings and neighbourhood demographics (fair housing).
- **Would need a paid source:** live listings, sold prices and valuations.
- Checks: `server/tests/realestate-estate-window.test.js`,
  `server/tests/realestate-agentwindow-honesty.test.js`,
  `concord-frontend/tests/realestate-agentwindow.test.tsx`.
