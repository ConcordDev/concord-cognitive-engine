# Trades dossier

Lens: **Trades** = Trades (home, `/lenses/trades`) + Carpentry, Plumbing, Electrical, HVAC, Welding, Masonry, Construction, Landscaping as kits. Batch 2 of the merge map (9 apps to 1).
Walked: Dec 17, 2026, 13:00–14:05 UTC, on concord-os.org as the test account Conclaude. Desktop at 1440 px wide; phone at 500 px wide (the narrowest the test browser allows, so the 390 px check is still open). Read and test only: nothing published, shared, sent or paid.
Product plan: PR 3288, `docs/lens-specs/trades-product-sheet.md`. Frame: `LENS_ASSEMBLY_LINE.md`.

**Readiness tier: Not ready.** The lens's core job, quote to job to invoice, breaks at every hand-off: an accepted quote makes no job, an invoice can't be made from a quote or job, nothing is sent and nothing prints. Jobs live in three stores with three status lists, so the Project desk shows 0 jobs and its actions fail with "not found".
**To reach Developing:** build order steps 1–5 below (one quote-to-invoice flow, one job store, invoice from job with PDF, phone layout, panel switching), then re-walk the electrician and plumber jobs.

## 1. Identity

**Who it's for.** A one-to-ten-person trade shop: an electrician or plumber who quotes, books, does and bills jobs from a truck; a general contractor running a renovation with change orders and inspections; the office person who dispatches the week.
**What it replaces.** Jobber, Housecall Pro and ServiceTitan (quote, schedule, dispatch, invoice, portal, recurring plans), plus each trade's calculator apps (NEC tables, pipe sizing, Manual J, block counts) and a Procore-lite for contractors.
**One-line pitch (plan's pick, "The Job Box").** One job box for every trade: quote it, book it, do it, bill it, with your trade's calculators in a drawer.
**Three roles walked.**
1. Electrician (Dana): quote a kitchen circuit job from the price book, send it, get it accepted, invoice it, record payment.
2. Plumber (Sam): book a week of jobs, dispatch a tech, clock time on site from a phone.
3. General contractor (Rivera remodel): track the job, add a change order, check permits, invoice the progress.

## 2. What full product means

| Stage | Done means | Trades today |
|---|---|---|
| 0 Intake | Every action and panel listed | Done on PR 3288 sheet: trades 65 actions, carpentry 38, plumbing 43, electrical 35, hvac 38, welding 43, masonry 43, construction 35, landscaping 55 |
| 1 Users and jobs | 2–4 roles, 3–6 jobs each, owner approved | Drafted on the sheet; not owner-approved |
| 2 Parity with depth | Musts built to depth with tests | Server has most Musts as separate actions; the UI doesn't chain them |
| 3 Identity | Owner picks one pitch | Three pitches; "The Job Box" recommended |
| 4 First ten minutes | "What's your trade?" start | Opens on the Project desk, an empty CRUD board |
| 5 Data in and out | CSV in, quote/invoice PDF, .ics out | None of these exist; header Export is JSON/CSV of artifacts |
| 6 Build | One flow, kits, redirects | Not started: 9 pages, quote-to-invoice built 7 times |
| 7–9 Walks | Builder walk, role walk, one re-walk | This dossier is the first role walk |
| 10 Ship | Record and follow-up issue | — |

**Full product, concretely:**
1. First open asks "What's your trade?" (nine tiles), loads that trade's starter price book and puts its kit first. Then three buttons: New quote, Add a customer, Open my kit.
2. One customer list, one job record, one status line: Quoted → Scheduled → On site → Done → Invoiced → Paid.
3. Quote from the price book with good/better/best options; send by link and PDF; customer accepts in a portal; acceptance creates the job.
4. Week schedule by tech, drag to book on desktop, tap to book on a phone; a phone job card with photos, notes and clock in/out that works in a basement with no signal.
5. Invoice from the job in one tap: quote lines plus logged time plus change orders, PDF, record payment.
6. Recurring service plans that make visits; reminders that say plainly they are not sent until a provider is connected.
7. Each trade's kit (calculators, code references with edition and disclaimer) in a drawer, not a separate app with its own jobs and invoices.

## 3. Walk findings

### Top 3 blockers

1. **Quote to invoice doesn't connect.** Dana built a $615.60 quote (correct math: $570 + 8% tax). "Send" only flips the status to sent; nothing is delivered and there is no PDF or link. Accepting in the portal preview marks it accepted but makes no job (`quotes-accept` only sets a status). The invoice form starts blank: free-text customer name, tax empty though the quote had 8%, every line retyped. Timesheet hours and change orders never reach the invoice. There are three invoice paths: Trades Invoices (`invoices-create`), the Project desk Invoice tab (`economy.createInvoice`), and each kit's own invoices.
   - Check: accept a quote in the portal → a job appears scheduled-ready with the quote's lines; "Invoice this job" makes an invoice with quote lines, logged time and approved change orders, the same tax, a PDF that downloads, and Record payment marks it paid. One invoice store; a test covers the chain.
2. **One job lives in three places with three status lists.** JOB-00001 made in Workbench → Dispatch shows statuses dispatched/en-route/on-site/completed; the Project desk calls it "Quoted" on a 7-step list; Field/GPS has a third list. The Project desk header says Jobs 0 / Active 0 while listing it, shows the raw date "2026-12-17T09:00", and Original Estimate $0.00 though the accepted quote was $615.60. Check Permits on that job threw three toasts: "not found", "Operation failed: not found", "Action failed" (artifact macros run on a domain-store id, `ProjectDeskPanel.tsx:500-510`). Change orders are React state only (`ProjectDeskPanel.tsx:280`) and are lost on reload. The Plumbing kit has its own technicians and dispatch ("No technicians yet" while Trades has one).
   - Check: one job store; the same job shows the same status in every view; Project desk counts it; dates read "Thu Dec 17, 9:00 AM"; Check Permits runs on it; a change order survives reload; a tech added in Trades appears in every kit.
3. **On a phone and between panels, the screen lies.** At 500 px the 21-item rail stacks above the content, so tapping "Calendar" changes the heading but the calendar is below the fold and the user sees nothing happen. Reload drops you back to Project desk. On desktop the heading changes at once but the old panel stays 1.5–5 s (heading "Technicians" over invoice content for about 5 s), sometimes blank, and scroll isn't reset. The calendar only books by mouse drag, scrolls sideways on a phone, and has no day view.
   - Check: at 390 and 500 px the rail is a bottom bar or a menu, the chosen panel is on screen after one tap, and the URL keeps the view (`?view=calendar`) across reload. On desktop the new panel or a skeleton shows within 150 ms. Calendar has tap-to-book and a day view on phones.

### Every issue

**Blockers**

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| B1 | Quotes → Portal | Accepting a quote makes no job (`server/domains/trades.js:921`) | Accept creates a job linked to the quote; test |
| B2 | Quotes | Send only sets status "sent"; no PDF, no link, nothing delivered, and the two-click confirm "Send to TEST customer…?" implies delivery | Send gives a shareable link and PDF; until a provider is connected the button says "Mark as sent" and the app says nothing was delivered |
| B3 | Invoices | Can't create from quote or job; free-text customer; tax not carried; lines retyped | "Invoice from job/quote" fills customer, lines, tax |
| B4 | Invoices | No detail view, PDF, edit, void or send on INV-00001 | Invoice opens; PDF downloads; edit/void with confirm |
| B5 | Project desk | Three invoice paths (Trades invoices, `economy.createInvoice` at `ProjectDeskPanel.tsx:2150-2175`, kit invoices) | One invoice store used by every view |
| B6 | Jobs | Three status vocabularies for one job (Workbench, Project desk, Field/GPS) | One status list everywhere |
| B7 | Project desk | Stats Jobs 0 / Active 0 while a job is listed | Stats count domain jobs |
| B8 | Project desk | Check Permits (and other quick actions) fail "not found" x3 on a Workbench job | Quick actions run on any job; no stacked error toasts |
| B9 | Project desk | Change orders not saved (local state); Original Estimate $0 | Change order persists; estimate = accepted quote total |
| B10 | Kits | Plumbing (and Electrical, HVAC, Masonry, Construction, Landscaping, Carpentry, Welding) each have their own jobs/clients/invoices; Trades tech not visible in Plumbing | Kits read the Trades stores; no second CRM |
| B11 | Phone 500 px | Rail stacks over content; tapped panel below the fold | Panel visible after one tap at 390/500 px |
| B12 | All views | Panel switch lag 1.5–5 s with wrong heading; blank viewport after load | New panel or skeleton in 150 ms; heading and content change together |
| B13 | Electrical kit | Wire-size picks 14 AWG for a 20 A design load ("ampacity wire 14 AWG (20A)"); ignores NEC 240.4(D) small-conductor limit (14 AWG max 15 A OCPD). Here it upsized to 12 AWG only for voltage drop; on a short run it would pair 14 AWG with a 20 A breaker (`server/domains/electrical.js:47`, `wireForAmps`) | 16 A continuous at 10 ft gives 12 AWG / 20 A; test for 240.4(D); results name the NEC edition used |

**Slows a pro**

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| S1 | Landing | Opens on Project desk, not a trade start | First open asks "What's your trade?"; later opens last view |
| S2 | Quotes | Needs a customer, and the message sends you to Workbench → Customers | "+ New customer" inline in the quote form |
| S3 | Quotes | Unlabeled qty/price/tax fields; no running total while editing; no price-book picker | Labels; live subtotal, tax, total; pick lines from the price book |
| S4 | Customers | Placeholder-only labels; Delete only, no Edit | Visible labels; edit in place |
| S5 | Price book | Empty with no starter for the trade; Edit/Delete hover-only (unusable on touch) | Starter book per trade; actions always visible on touch |
| S6 | Calendar | No "add job" on the calendar; drag-only; no tech assignment there | Tap an empty slot to book; pick tech in the booking |
| S7 | Dispatch | "Dispatch" rail item opens a board with no create or assign; only Workbench → Dispatch has "New job", and no assign-tech control seen | Create and assign from the dispatch board |
| S8 | Timesheets | Job is a free-text "Job ID (optional)"; time doesn't roll into the invoice | Pick the job from a list; time lines appear on its invoice |
| S9 | Field/GPS | No map; unlabeled lat/lng boxes | Map of today's jobs; labels; say GPS isn't live if it isn't |
| S10 | Invoices | Header rounds "$616 outstanding" while the invoice is $615.60 | Money shows cents everywhere |
| S11 | Change orders | No client approval or signature step | Change order goes to the portal for approval |
| S12 | Phone | Reload loses the view; drag on touch unproven; Thursday column stretches to fit job text | View in URL; touch booking; fixed column width with truncation |
| S13 | Kits | Plumbing water-heater sliders read "— people" / "— at peak" (no value shown) | Slider shows its value |
| S14 | Live status | LiveIndicator "Connecting" → "Disconnected" on Trades; "Connecting" → "Offline" on Plumbing | Hide it, or show a true state with a retry |

**Polish**

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| P1 | Header | "Data tier: Real. Real but static / open-access dataset." over the user's own business records (`manifest.ts` trades `dataTier: 'REAL_FREE'`); kits say "Live" with their own wording | One honest label: "Your records, saved to your account" |
| P2 | Header | Sticky data-tier banner covers the H1 on scroll | H1 never under the banner |
| P3 | Sub-nav | Lists Home Improvement and DIY, misses Landscaping (`lib/destinations.ts:60`) | Sub-nav matches the plan's nine kits, then becomes kit drawers |
| P4 | New quote button | Floating button (`page.tsx:266`) under the music bar at desktop; over the help "?" on phone | Clear of site chrome at 390/1440/1920 |
| P5 | Calendar/Dispatch | Hour labels "12p, 13p, 14p…17p" (`SchedulingCalendarPanel.tsx:107`, `DispatchBoardPanel.tsx:91`) | "1p…5p" or 24 h without suffix, per locale |
| P6 | Calendar | "All open jobs are scheduled." with zero jobs; "1 jobs scheduled"; today not highlighted | Empty-state copy; plural; today column marked |
| P7 | Accent colours | Teal, cyan, amber, purple, sky and orange buttons across panels | One action colour (safety yellow) |
| P8 | Job card | "Keep this job: Save job as DTU / Draft in Thread" jargon | Plain words or hidden behind a menu |
| P9 | Kits | Calculator ids shown as chips (`electrical.conduitFill`, `plumbing.pipeSize`) | Hide internal ids |
| P10 | Project desk | Two "Materials" buttons; "Detail" only pins a chip | One Materials; Detail opens the job |
| P11 | Technicians | Avatar initials from "TEST" | Initials from first and last name |

### What worked

- Quote math is right ($570 + 8% = $615.60) and price-book margin is right ($85 cost, $240 price → 64.6%).
- Quote send has a two-click confirm naming the customer (fixes FIX-trades-010's original complaint).
- Timesheet clock in/out works and records the job.
- Calendar drag from Unscheduled to Thursday 9a booked the job on desktop.
- Electrical kit: clear "Planning aid only" disclaimer, labelled calculator fields, conduit/box/wire tools with basis shown ("NEC 310.16 @ 75°C copper, 125% continuous, ≤3% drop"), and a voltage-drop upsize note.
- Plumbing kit: careful code quick-reference that paraphrases IPC tables, cites table numbers and tells you to check your AHJ's adopted edition.
- The server already has most of the Musts as actions (portal view and respond, recurring visits, payments list, pricebook, report overview); the work is mainly joining them.

## 4. Visual direction

Recommend the plan's **A. The Job Box**.
- **Palette:** safety yellow `#FFC814` as the only action colour (buttons, active tab, the chalk line); gang-box steel `#5B636B` for chrome and borders; concrete `#C9C6BF` for secondary text on dark and panel fills on light; ink `#111315` background (dark) / `#F4F2EE` (light). Status: Done green `#3BA55C`, Late red `#D64545`, both with text labels, never colour alone.
- **Type:** Barlow Condensed 600 for job names and headings (H1 32/36, card title 20/24); Barlow 400/500 for controls and body (15/22, 13/18 secondary); JetBrains Mono 500 for money, measurements and times (tabular figures, right-aligned in tables).
- **Layout desktop (1440):** left rail 220 px with four groups (Work, Schedule, Money, Kits); main 1fr; right job drawer 400 px when a job is open. Job card: 12 px radius, 1 px steel border, 16 px padding, stage strip across the top.
- **Layout phone (390–500):** bottom bar with five tabs (Today, Jobs, Schedule, Money, Kit) at 56 px tall; job card full-screen with a sticky action row (Clock in, Photo, Note, Invoice) at 48 px touch targets; calendar becomes a day list with a week strip.
- **Signature:** the chalk line snap. When the server confirms a stage change, a 2 px yellow line snaps across the job card left to right in 180 ms (ease-out), dust fades in 300 ms, and the next stage lights. Nothing animates before the server says yes. Respect reduced motion (fade only).
- **Kits as drawers:** each trade's calculators open as a drawer from the right (480 px desktop, full-screen phone) with the trade's icon and the code edition and disclaimer pinned at the top.
- **Panel switches:** no `AnimatePresence mode="wait"` between views (it holds the old panel); swap instantly and show a skeleton.
- **Visual-help repos (all MIT).** I didn't open them for this pass; going by what each is for: MengTo/Skills and struqapp/struq-design fit Trades (type scale, dense tables, form layout, token discipline, removing the generic dark-card look). sickn33/agentic-awesome-skills may help with a UI-review step before each PR. The 3D repos (Moh4696/open-3d-skills, cloudai-x/threejs-skills) aren't needed; draw the job box, chalk line and kit icons as 2D SVG so they stay light on a phone in a basement.

## 5. Code map

**Pages (`concord-frontend/app/lenses/`)**
- `trades/page.tsx` (275 lines): `TradesView` union, `GROUPS` rail (:90), default view `'project'` (:159), shortcuts via `useLensCommand` (:162), `DepthBadge` (:190), `LiveIndicator` (:200, `useRealtimeLens('trades')` :158), `AnimatePresence mode="wait"` panel swap (:236–246, cause of lag), floating New quote (:266).
- Kit pages: `electrical` 16 lines (mounts `ElectricalWorkspace`), `carpentry` 84, `plumbing` 136, `hvac` 120, `welding` 81, `masonry` 150, `construction` 135, `landscaping` 76. Sub-nav from `components/common/DestinationNav.tsx` with `lib/destinations.ts:60` (`absorbs` list includes home-improvement and diy, not landscaping).

**Trades components (`concord-frontend/components/trades/`)**
- `ProjectDeskPanel.tsx` (2536): second job system on `useLensData('trades', …)` (:324) and `useRunArtifact` (:328); merges domain jobs with `value: 0` and a status map (:330–366); `handleAction` runs artifact macros on domain ids (:500–510); change orders in `useState` (:280, add :626–640); Invoice tab uses `apiHelpers.economy.createInvoice` (:2150–2175); Check Permits (:2420).
- `QuotesPanel.tsx` (180; send confirm :158), `InvoicesPanel.tsx` (178; free-text `customerName`), `CustomerPortalPanel.tsx` (143), `PricebookPanel.tsx` (139), `SchedulingCalendarPanel.tsx` (165; hour label :107, empty copy :141), `DispatchBoardPanel.tsx` (149; :91), `DispatchShell.tsx` (217), `TradesWorkbench.tsx` (390; only "New job"), `TechniciansPanel.tsx` (121), `TimesheetsPanel.tsx` (109; free-text job id :16), `FieldTrackingPanel.tsx` (145), `RecurringPlansPanel.tsx` (119), `PaymentsPanel.tsx` (93), `NotificationsPanel.tsx` (131), `ReportingPanel.tsx` (122), `ReviewsPanel.tsx` (108), `BookingsPanel.tsx` (103), `RouteOptimizerPanel.tsx` (105), `TradesKeepMenu.tsx` (140), `TradesFeed.tsx` (75).

**Kit components** (each with its own job/client/invoice store to retire): `plumbing/FieldServiceConsole.tsx` (1241), `hvac/FieldService.tsx` (1536) and `HvacDeskPanel.tsx` (901), `electrical/ElectricalDeskPanel.tsx` (729) and `EstimateInvoiceFlow.tsx`, `carpentry/JobOps.tsx` (1021), `welding/WeldingOperations.tsx` (1278), `masonry/ContractorSuite.tsx` (1481), `construction/FieldManagementPanel.tsx` (1341) and `ProjectRegistryPanel.tsx` (797), `landscaping/GardenStudio.tsx` (2609) and `JobDispatchBoard.tsx`. Calculators to keep: `electrical/NecCalculators.tsx`, `NecCodeCalc.tsx`, `PanelScheduleBuilder.tsx`, `OneLineDiagram.tsx`; `plumbing/PlumbCalc.tsx`, `CodeReferencePanel.tsx`; `hvac/ManualJCalc.tsx`, `DuctDesigner.tsx`; `welding/WelderProcedures.tsx`; `masonry/MasonStuff.tsx`, `wall-verification.ts`; `carpentry/CarpentryShop.tsx`; `landscaping/PlantFinder.tsx`, `GardenBeds.tsx`.

**Server (`server/domains/`)**
- `trades.js`: the store to keep. Customers, jobs (`job-create`, `job-update-status`, `job-assign`), quotes (`quotes-*`, accept :921 sets status only), invoices (`invoices-create` :1304, `invoices-record-payment`), timesheets, technicians, schedule (`schedule-set`, `schedule-week`), portal (`portal-view`, `portal-quote-respond`), recurring (`recurring-plans-*`, `recurring-generate-visit`), `notifications-send` (honest: "No SMS or email provider is connected; nothing was sent."), `payments-create-link` / `payments-mark-paid` (wait on money work), artifact macros `checkPermits` (:122) etc.
- Kit domains: `electrical.js` (`wireForAmps` :47, `wireSize` :371), `plumbing.js`, `hvac.js`, `carpentry.js`, `welding.js`, `masonry.js`, `construction.js`, `landscaping.js`.
- Manifest: `concord-frontend/lib/lenses/manifest.ts:1528` (trades `dataTier: 'REAL_FREE'`, exports json/csv/pdf/xlsx, empty-state copy that already admits no SMS/email/card).

**Tests today:** frontend `tests/trades-keep-menu`, `trades-status-filter-name`, `trades-002-job-delete`, `trades-project-desk-domain-jobs`, `trades-honesty`; server `tests/trades-keep`, `medium-goals-trades`, `trades-job-stores-drive`, `trades-002-job-delete`; root `tests/trades-dialog-enter-validation.test.mjs`; `components/trades/QuotesPanel.edit.test.ts`; kit tests in `electrical/__tests__`, `construction/__tests__`, `masonry/__tests__`, `welding/__tests__`, `plumbing/Plumbing.coverage.test.tsx`.

## 6. Open fix tickets (`audit/fix-list/fix_tickets.jsonl`)

| Ticket | Status | Summary | Walk says |
|---|---|---|---|
| FIX-trades-002 | OPEN | Workbench jobs missing/out of sync in Project desk | Partly done (jobs listed) but stats 0, status wrong, actions fail: keep open, fold into build step 2 |
| FIX-trades-003 | OPEN | No delete for jobs, customers, quotes | Customers and quotes have Delete now; jobs not seen in Trades |
| FIX-trades-005 | OPEN | Negative qty/price; blank Create | Not retested |
| FIX-trades-007 | OPEN | Quick actions do nothing | Now they fail loudly ("not found" x3): still open |
| FIX-trades-008 | OPEN | A11y names on job fields, selects | Still seen: unlabeled qty/price/tax, due date, number spinbutton |
| FIX-trades-009 | OPEN | Project desk accepts blank New Job | Not retested |
| FIX-trades-010 | OPEN | Quote Send with no confirm | Confirm now names the customer; still delivers nothing (B2) |
| FIX-trades-012 | OPEN | Job delete without confirm | Not retested |
| FIX-trades-001/004/006/011 | FIXED_PENDING_VERIFY | New Job dialog closing; Esc on composer | Not hit on this walk |
| FIX-electrical-001 | OPEN | Wire-size wrong ampacity for 12 AWG | Related: 14 AWG chosen for 20 A design (B13) |
| FIX-electrical-007 | OPEN | Panel schedules don't persist | Not retested |
| FIX-plumbing-007 | OPEN | No client-create in Field Service | Moot once kits use Trades customers (B10) |
| FIX-plumbing-014/015/016 | OPEN | Price book markup, negative, cap | Moot once one price book |
| FIX-carpentry-009, FIX-welding-011 | OPEN | Invoice without breakdown / $0 invoice | Moot once one invoice store |
| FIX-construction-001…005, 010 | OPEN | Deletes without confirm, validation, "[General]" names, "Open job board" does nothing | Construction CPM not walked; carry into its kit step |
| FIX-masonry-002…005, 008, 011–014, 016 | OPEN | Takeoff validation, PDF render, schedule edit | Kit step for masonry |
| FIX-welding-001…003, 006, 007, 009, 010, 012 | OPEN | WPS/PQR validation, timezone, calculators | Kit step for welding |
| FIX-hvac-002/003/008/009/010/012 | OPEN | CRM confirm, load estimate edit, validation | Most moot after one CRM; keep 003 (load estimates) |
| FIX-landscaping-003 | OPEN | Schedule job disabled with no reason | Moot after one scheduler |
| FIX-diy-*, home-improvement | OPEN | DIY bugs | DIY and Home Improvement aren't in the plan's nine; owner decides where they go |

## 7. Build order for Sonnet

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

One PR each, smallest first. Every PR adds tests and keeps the walk's test data loadable.

1. **Honest labels and chrome (small).** Data-tier caption for trades to "Your records, saved to your account" (`manifest.ts`), hide LiveIndicator when not live, fix hour labels (P5), calendar empty copy and plural (P6), money with cents (S10), move the New quote button clear of the music bar and help button (P4), sub-nav per plan (P3). Tests: label snapshot; `formatHour(13) === '1p'`; FAB not overlapping at 390/1440 (layout test or Playwright).
2. **One job record.** Project desk reads `job-list` as the source of truth; stats count it; one status list (Quoted → Scheduled → On site → Done → Invoiced → Paid) mapped in one place and used by Workbench, Project desk and Field/GPS; dates formatted; quick actions call domain actions by job id or are hidden. Tests: same job, same status in three views; Check Permits on a domain job returns ok; no "not found".
3. **Change orders saved.** Server actions `change-order-create/update/list` on the job; Project desk uses them; Original Estimate = accepted quote total. Tests: reload keeps change order; estimate equals quote.
4. **Quote → job.** `quotes-accept` (and portal accept) creates a job linked to `quoteId` with customer and lines; quote form gets inline new customer, labels, live totals and price-book picker. Tests: accept creates exactly one job; double accept doesn't make two.
5. **Job → invoice, one invoice store.** "Invoice this job" builds lines from quote + approved change orders + timesheet hours at the tech's rate, carries tax; invoice detail view, edit/void with confirm, PDF download; retire `economy.createInvoice` path in Project desk. Tests: invoice total = quote + CO + time; PDF has lines and total; record payment marks paid.
6. **Panels and phone.** Remove `AnimatePresence mode="wait"` between views; view in URL (`?view=`); skeletons; at <768 px the rail becomes a bottom bar of five tabs and a menu; tapped panel scrolls to top. Tests: switching view renders new panel synchronously; reload keeps view; 390 px layout test.
7. **Schedule that works on a phone.** Tap-to-book on calendar slots with tech picker; day list view on phones; assign tech from dispatch board; timesheet job picker. Tests: book by tap; booking appears on the tech's day; timesheet links to job by select.
8. **Send honestly and share.** Quote and invoice get a portal link and PDF; "Send" reads "Mark as sent" until a provider is connected and says nothing was delivered; portal shows line items. Tests: link opens read-only portal for that quote only; another account can't open it.
9. **Kits as drawers.** Each kit page becomes a drawer on `/lenses/trades?kit=<trade>` with its calculators and code reference only; kits read Trades customers/jobs/invoices; retire kit CRUD stores (plumbing FieldServiceConsole, hvac FieldService/HvacDeskPanel, electrical ElectricalDeskPanel/EstimateInvoiceFlow, carpentry JobOps, welding WeldingOperations, masonry ContractorSuite, construction FieldManagementPanel, landscaping JobDispatchBoard); redirect the eight routes; add disclaimers and code edition to masonry, welding, carpentry and construction (the plan lists them missing). Fix NEC 240.4(D) in `wireForAmps` (B13). Tests: redirects; a tech made in Trades shows in a kit; 14 AWG never paired with a breaker over 15 A.
10. **First ten minutes and data in/out.** "What's your trade?" start with starter price books; customers CSV import (Jobber columns); invoices CSV and schedule .ics export; Job Box identity (palette, type, chalk-line snap on server-confirmed stage change). Tests: import 3-row Jobber CSV; .ics opens with correct times; snap fires only after server ok; reduced motion respected.

## 8. Finished-product checklist

**Users**
- [ ] 2–4 roles, each with 3–6 jobs, approved by the owner (drafted on the sheet)
- [ ] Every job done end to end by an outside tester (this walk: electrician and plumber blocked mid-job; contractor blocked)
- [ ] Real-device checks done by the owner (390 px untested; test browser minimum is 500 px)

**Depth**
- [ ] Every Must built to depth with a test (quote → job → invoice chain missing)
- [ ] No feature graded only as "exists" (send, portal, field GPS are "exists")
- [x] What the app won't do is said in the app (empty-state copy and `notifications-send` say no SMS/email/card yet) — but quote Send's confirm still implies delivery

**First run**
- [ ] Starter or guided empty state (opens on empty Project desk)
- [ ] Stock content for every shelf (price book empty)
- [ ] Every "new" action has a sensible name and place (New job only in Workbench → Dispatch)
- [ ] Every empty state says why and what next ("All open jobs are scheduled." with none)

**In and out**
- [ ] Imports work (no customer CSV)
- [ ] Every way out round-trips (no quote/invoice PDF, no .ics)
- [ ] Saved work from old versions still loads (untested; kit stores need migration)

**Holds up**
- [ ] Autosave survives a busy server (change orders not saved at all)
- [ ] Edge list per job has tests (offline basement, expired quote, holiday visit, kit out-of-range)
- [ ] Two accounts can't see each other's work (server uses `tradesActor(ctx)`; portal link not built yet)

**Feels right**
- [ ] Useful at 1280; no overlap at 1440/1920; fits 390 (FAB under music bar; phone rail)
- [ ] Shortcuts work whatever has focus (j/d/c/t/q/i/w/r exist; not retested in inputs)
- [ ] What the user made stays on screen after create (yes for quotes and jobs; no for change orders after reload)
- [ ] Identity, honesty, kit and rubric gates pass

**Record**
- [ ] Parity claim cites the role walk
- [ ] Leftover polish in one follow-up issue
- [ ] Lessons added to the assembly line doc

## 9. Test data left in Conclaude

All private, all labelled TEST, nothing sent or paid:
- Customer "TEST customer — Rivera kitchen (walk Dec 17)" (555-0100, test-rivera@example.com, 1 Test St, Example City)
- Price book item "TEST install 20A circuit" ($85 cost / $240 price)
- Quote "TEST quote — kitchen circuits (walk Dec 17)", $615.60, marked sent then accepted in the portal preview (nothing delivered)
- Invoice INV-00001, $615.60, unpaid, due 2027-01-15 (no payment recorded)
- Technician "TEST tech — Sam plumber (walk Dec 17)" (555-0101, skills plumbing, drains)
- Job JOB-00001 "TEST job — clear kitchen drain (walk Dec 17)", high priority, scheduled Thu Dec 17 9a
- One timesheet entry, 1:09:26–1:09:30 PM UTC Dec 17, on JOB-00001
- Change order "TEST change order — replace trap (walk Dec 17)" +$120 pending (held only in page state; gone after reload)
- Electrical wire-size calculation (16 A, 50 ft, 120 V) run but not saved to a job
