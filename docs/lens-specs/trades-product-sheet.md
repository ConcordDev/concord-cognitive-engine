# Trades — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** run a trade business from the truck: quote, schedule, do the job, prove it with photos, invoice, with the right code calculator for your trade one tap away.

## 0. Intake

Lenses merged in: `trades` (home), `carpentry`, `plumbing`, `electrical`, `hvac`, `welding`, `masonry`, `construction`, `landscaping`.

| Domain | Actions | Keep / merge / drop |
|---|---|---|
| trades | 65 | Keep as the **one business flow**: customers, quotes, bookings, jobs, dispatch, technicians, timesheets, photos, invoices, recurring plans, price book, customer portal, reviews |
| carpentry | 38 | Keep the cut list and lumber calculators as the Carpentry kit. Its job/estimate/invoice parts fold into trades |
| plumbing | 43 | Keep the IPC fixture-unit and pipe sizing as the Plumbing kit |
| electrical | 35 | Keep the NEC calculators (voltage drop, conduit fill, load) as the Electrical kit |
| hvac | 38 | Keep the load calc (already says "Not an ACCA Manual J") as the HVAC kit |
| welding | 43 | Keep procedures (WPS), joint and filler calculators, AWS D1.1 references as the Welding kit |
| masonry | 43 | Keep block, brick, mortar and concrete estimators as the Masonry kit |
| construction | 35 | Keep the CPM schedule, permits and inspections for larger jobs |
| landscaping | 55 | Keep plant, area, mulch and irrigation calculators; recurring maintenance visits use trades' recurring plans |

**Main finding:** the quote-to-invoice flow is built seven times. One flow (trades) stays; each trade keeps only its calculators and references as a "kit". Generic CRUD stores are still mounted in hvac, electrical, trades `ProjectDeskPanel` and diy: remove them. `payments-create-link` and `payments-mark-paid` wait on money work; invoices can be recorded as paid by hand.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Owner-operator (plumber, electrician) | Jobber, Housecall Pro | Quote a job | Customer calls with a leak | Customer accepts a clear quote | Quote sent, accepted in the portal, becomes a job |
| Owner-operator | Jobber | Schedule and dispatch | Three jobs tomorrow | Each tech at the right house on time | Schedule week, dispatch board, route order |
| Technician | Housecall Pro app | Do the job and prove it | Arrives on site | Customer signs off | Clock in/out, before/after photos, status Done |
| Owner-operator | Jobber | Get paid | Job done | Invoice in the customer's inbox, payment recorded | Invoice PDF; payment recorded by hand until money work |
| Electrician | NEC handbook, Southwire calculator | Size a circuit | 60 A feeder, 150 ft run | Inspection passes | Voltage drop and conduit fill with the NEC edition shown |
| Plumber | IPC tables | Size a drain | Bathroom remodel | Inspection passes | Fixture units and pipe size with the code edition shown |
| Carpenter | Cut list apps | Buy the right lumber | Deck plan | One trip to the yard | Cut list with waste, board count |
| Landscaper | LMN, Jobber | Run weekly maintenance | 40 lawns | Every lawn visited on its day | Recurring plan generates visits |

Real devices: a phone at 390 px in the truck and on site (gloves, sun glare, bad signal); a laptop at night for quotes and invoices.

Won't do: replace the inspector ("calculations follow <code edition>; your local inspector and code have the final say", shown on every kit result); pull permits for the user; take card payments until money work is back on.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Quote · build | Quote from the price book | Must | line items, labour, materials, markup, tax, options (good/better/best) | starter price book per trade | `quotes-*`, `pricebook-*`, `calculateEstimate` | quote totals match lines |
| Quote · send | Customer portal quote | Must | accept, reject, comment | none | `quotes-send`, `portal-quote-respond` | accept turns it into a job |
| Schedule · plan | Week schedule and dispatch | Must | drag a job to a tech and time | none | `schedule-*`, `dispatch-board`, `job-assign` | drag keeps after reload |
| Schedule · route | Route order for the day | Expected | start point, stops | none | `route-optimize` | order shortens drive time |
| Job · on site | Job card on the phone | Must | status, notes, photos, checklist | none | `job-update-status`, `job-photos-*`, `field-status-update` | photo uploads on a weak connection |
| Job · time | Tech clock in/out | Must | per job, breaks | none | `timesheets-*` | hours roll into the invoice |
| Bill · invoice | Invoice from job | Must | from quote, add extras, PDF, record payment | none | `invoices-*`, `generateInvoice` | invoice = accepted quote + extras |
| Bill · recurring | Maintenance plans | Must | interval, price, auto-create visits | none | `recurring-plans-*`, `recurring-generate-visit` | weekly plan makes 4 visits a month |
| Buy · materials | Purchase order to a supplier | Expected | from job materials | none | `generatePO`, `materialsCost` | PO lists the job's materials |
| Kit · electrical | NEC calculators | Must | voltage drop, conduit fill, load, edition | NEC tables | electrical actions | matches a worked NEC example |
| Kit · plumbing | IPC sizing | Must | fixture units, drain and vent size | IPC tables | plumbing actions | matches a worked IPC example |
| Kit · others | Carpentry, HVAC, welding, masonry, landscaping calculators | Must | each with its source and limits shown | per trade | each domain | each shows its source |
| Big job · schedule | CPM schedule, permits, inspections | Expected | tasks, dependencies, critical path | none | construction actions, `checkPermits`, `scheduleInspection` | critical path matches a hand check |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and batch 1: not The Stall's market canvas, not The Punch Clock's manila cards and carbon blue.

**A. The Job Box (recommended).** The steel gang box in the truck bed: safety yellow, scuffed steel, a chalk line, a carpenter's pencil behind the ear.
- **Signature: the chalk line snap.** When the server marks a job stage done (quoted, scheduled, on site, done, invoiced), a chalk line snaps across the job card and the next stage lights. Nothing snaps until the server confirms.
- **Palette family:** safety yellow as the only action colour, gang-box steel grey, concrete, ink black.
- **Type:** Barlow Condensed for job names, Barlow for controls, JetBrains Mono for measurements and money.
- **Kits:** each trade's calculators sit in a drawer of the box, with the trade's own icon.

**B. The Blueprint Table.** Cyanotype blue sheets on a drafting table with a scale ruler. Signature: a job's plan gets a "Approved" stamp only when the customer accepts in the portal. Risk: deep blue sits near The Star Chart.

**C. The Tailgate.** The truck's tailgate as a desk, a clipboard, mud on the boots. Signature: the clipboard's top sheet flips to the next job when the current one is marked done. Strong on a phone, thinner on a laptop.

## 4. First ten minutes and defaults

First open: "What's your trade?" with nine tiles. The pick sets the starter price book and puts that trade's kit first. Then three buttons: **New quote**, **Add a customer**, **Open my kit**.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| New quote | "Quote for <customer>" | from price book | Quotes | the quote, first line open |
| Add a customer | name typed | residential by default | Customers | the customer, address field |
| New job | from an accepted quote | the quote's lines | Schedule, unassigned | the job, assign open |

Empty states: Schedule with no jobs says "Accept a quote or add a job and it lands here." Kit results always show the code edition and "Inspector has the final say."

Selection rules: the open job stays open across rooms; a running clock-in never stops when the phone locks.

## 5. Data, in and out, edges

Save: a busy shop is 2,000 jobs a year with 5–20 photos each. Photos upload in the background and retry; the job shows "photos waiting to upload" until the server has them.

| In / out path | Round-trip test |
|---|---|
| Customers in from CSV (Jobber export) | 500 rows, addresses intact |
| Quote and invoice PDF out | opens on the customer's phone |
| Invoices out as CSV for the accountant | totals match |
| Schedule out as .ics | techs see jobs in their own calendar |

| Job | Edge case | Test or reason |
|---|---|---|
| On site | no signal in a basement | job card works offline, syncs later |
| Quote | customer accepts an expired quote | asks the owner to re-confirm prices |
| Recurring | visit lands on a holiday | moved to next working day, shown |
| Kit | input outside the table's range | refuses in words, no extrapolation |

## Build plan

1. Owner picks the identity.
2. One flow: keep trades' quote/job/invoice; point the eight trade pages' estimate and invoice buttons at it; remove the generic CRUD stores.
3. Kits: one drawer per trade, every result with its code edition and limits; add the missing disclaimers in masonry, welding, carpentry and construction.
4. Phone-first job card with offline save.
5. Redirect the eight trade routes to `/lenses/trades?kit=<trade>`; no domain deleted.
6. Builder walk on a phone outdoors, then a role walk as a plumber doing one job end to end.

Reuse: trades' 65 actions and panels, every trade calculator, `technicians-live-map`, the customer portal.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
