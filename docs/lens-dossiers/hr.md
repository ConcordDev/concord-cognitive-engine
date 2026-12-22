# HR dossier (The Punch Clock)

**Readiness tier: Not ready.** Rated after the first walk on Dec 17, 2026: pay ignores the clock, workers can't punch themselves in, and full I-9 numbers show on screen.

**To reach Developing:** pay from clocked hours with hourly and overtime, a worker clock-in of their own, honest calculators and I-9 numbers masked (blockers 1 to 3). Production then needs a second walk passed.

Walked 2026-12-17 on concord-os.org as the Conclaude account, desktop 1440 px and phone width (500 px, the narrowest the test browser allows; the checklist asks for 390 px, so re-check there, clipping will be worse). HR is batch 1 of the merge map: `hr` (home) + the org-design half of `organ` + Track 5 (BLS labour data) of `strategic-adds`. The walk used /lenses/hr end to end (all 11 tabs and 3 views) plus /lenses/organ. strategic-adds was not walked; its open tickets are cited in section 6. Plan tested against: `docs/lens-specs/hr-product-sheet.md` on PR 3288, and the concept in `docs/lens-dossiers/punch-clock/DOSSIER.md` on main.

People walked:
1. **Rosa, owns a small diner with 8 hourly staff**: hire a line cook, run a two-week pay run, approve time off, keep I-9s on time.
2. **Dev, line cook punching in on a phone**: clock in at the start of a shift, see hours, ask for days off, see a pay stub.
3. Light pass as an **office manager onboarding a hire**: checklist, documents, policy acknowledgement, a job post and an applicant through to hired.

All test items are made up and labelled TEST (list in section 9). Nothing was published, shared, sent, minted or paid. Pay runs here only calculate.

## 1. Identity

HR is the back office for a small business with hourly staff: who works here, when they worked, what they're owed, who's off, who's next to hire. It calculates pay and tracks paperwork. It does not move money or file taxes, and says so in one line on the Pay Window.

Concept (not yet owner-approved): **The Punch Clock.** A shop-floor time clock. Manila time cards (#E8D5A3) sit in a steel grey-green rack (#5E6B63, keep it mid tone, the concept rail rendered near-black). Carbon-copy blue (#2B4C9B) is the only action colour. Enamel black (#1C1C1A) for ink and the clock face. Big Shoulders Display for headings, Mulish for text, Sometype Mono for times and money (load the real face; the concept rendered a Courier look-alike). Signature moment: the card stamps IN or OUT in carbon blue only after the server returns the punch; a refused punch shows the reason in words on the card, never a bare red flash. Five rooms on the rail: **Rack** (people), **Clock** (time), **Pay Window** (pay runs), **Hiring Board** (jobs and applicants), **Back Office** (compliance, policies, org design, labour data). Plus a worker phone view: **Punch, Time off, Pay stubs, Me**.

Tokens and images ready: `docs/lens-dossiers/punch-clock/tokens.css`, `tokens.json`, `images/punchclock-a-desktop-home.jpg` .. `punchclock-d-identity-sheet.jpg`. Target file once approved: `concord-frontend/components/hr/app/punchclock.css`. Owner questions 1–8 in the concept DOSSIER.md still open (pay frequency default, state tax, geofence, worker accounts, etc.).

## 2. What "full product" means (build stages)

From the plan's jobs and parity Musts, in the order a user meets them:

1. **Honest first screen.** Drop the "Simulated · Not real data" banner (the data is the user's own); one line on what HR does and won't do. Starter: "Add your first person" or "Import a CSV", with a sample crew the owner can load and delete.
2. **One employee store.** HR and org design (organ) read and write the same people. Today they are two stores: organ shows "0 people" while HR has 1.
3. **A real hire form.** Pay type (hourly/salary), rate, start date, employment type, email/phone, manager, department; CSV import with a preview and error rows.
4. **Onboarding from a template** with due dates, including I-9 Section 2 within 3 business days of start; documents attach, not free text.
5. **Time clock that holds up.** Worker self-punch on their phone, breaks, missed-punch fix with a reason and the manager's approval, weekly timesheet, export, the business's time zone.
6. **Pay that uses the clock.** Hourly pay from approved hours, federal overtime over 40 h a week (45 h at $20 = $800 + 5 × $30 = $950 gross), salary prorated for a partial period; preview before saving; stubs open and print as PDF; void a run; state tax field or honest "not included".
7. **Time off with accrual.** Accrual or front-load set per policy, prorated for new hires, balances that update the moment a request is approved.
8. **Hiring board.** Jobs open and close, applicants move across columns, "Hired" makes the employee (pre-filled), job closes when filled.
9. **Compliance.** Policies with acknowledgement tracking, I-9 tracking that stores type, expiry and last 4 only.
10. **Org design** (from organ): org chart, headcount plan, scenarios, snapshots, comp rollup, all on the one store.
11. **Labour data** (BLS): occupation and area wages from the real OEWS series, with the series id and date shown; no made-up "market" figures.
12. **Worker accounts.** A worker signs in as themselves (invite link), sees only their own punches, time off, stubs and details.

Won't do (say it in the app): move money, file taxes or forms with any agency, run background checks.

## 3. Walk findings

### Top 3 blockers

1. **Pay ignores the clock.** The pay run pays every active employee their annual salary ÷ periods, whatever they worked. A worker with 0 clocked hours got a full $1,600 gross. There is no pay type, no hourly rate, no overtime, and the run saves as "completed" at one click with no preview. (`server/domains/hr.js` `computeStub` ~950, `payroll-run` ~977.)
   - Acceptance: an hourly worker with 45 approved hours at $20 in one week gets $950.00 gross; an hourly worker with 0 hours gets $0 and is listed as "no hours"; a salaried hire who started mid-period is prorated; the run shows a preview table first and saves only on Confirm; a saved run can be voided.
2. **No worker side.** Workers can't punch in. The owner picks a name from a dropdown and clocks them in; Self-Service is "Sign in as employee…" (the owner impersonates anyone). On a phone the Clock in control is two screens down, under the install banner and bottom bar.
   - Acceptance: a worker opens an invite link, signs in as themselves, and sees one big Punch button in thumb reach at 390 px that stamps IN/OUT after the server confirms; they can't see anyone else's data; the owner can no longer "sign in as" a worker.
3. **Honesty and sensitive data.** (a) The Calculators "compensation benchmark" told me a line cook in Columbus, OH earns a **$110k median, suggested offer $120k**; it's a hard-coded tech-salary formula (base $110k, location multiplier only for a few big cities), shown as market data. Real median for cooks is roughly a third of that. (b) I-9 "Document #" stores and shows the full document number ("U.S. Passport · # TEST000000"). (c) An amber "Simulated · Not real data" banner sits over real payroll and clock data, and stubs say "paid 2026-12-19" for a future date when nothing is paid.
   - Acceptance: comp figures come only from BLS OEWS for the occupation and area, with series id and date, or say "no data for this job and area"; the I-9 form takes document type, expiry and last 4 only, and old rows are migrated to last 4; no Simulated banner on HR; stubs say "Pay date" and "Net (calculated)"; YTD reads "YTD net (calculated)".

### Every issue the walk hit

Graded **B** Blocker, **S** Slows a pro, **P** Polish.

**First run and frame**
- **B** First open: "No employees yet" with one Add button; no import, no sample crew, no guidance. Fix: starter as in stage 1. Check: fresh account reaches a populated Rack in one click or imports a 5-row CSV.
- **S** "Simulated · Not real data" banner comes from the manifest (`dataTier: 'SIM_GRADE_A'`, `lib/lenses/manifest.ts` ~3381) via `DepthBadge`/`useDepthBadge`. Fix: set HR's tier to the user's own data and drop the banner. Check: no banner on /lenses/hr.
- **S** HR's top bar shows the **Projects** family strip (`lib/destinations.ts` line 49: projects absorbs hr). Organ shows the **Healthcare** strip and a notice "deprecated — scheduled to merge into the paper lens as a absorbed" (`lib/lenses/lens-status.ts` ~297 says organ → paper; merge map says organ → HR; grammar from `DeprecatedLensNotice.tsx` 25–33). Fix: one source of truth = merge map; HR is its own family; organ redirects to HR's Back Office. Check: unit test that every lens-status `mergeTarget` agrees with the merge map.
- **S** 3 view pills + 11 tabs + a .dtu chip on one header; count badges change tab widths so the strip jumps. Fix: five rooms on the rail (section 1). Check: no layout shift when a count changes.
- **P** Site footer, install banner, music bar and the floating "Add a person" button overlap the bottom of the page at 1440 and on phone (same chrome issue as PR 3286). Check: nothing overlaps at 1440/1920; FAB clears the bottom bar at 390.

**Rack (people)**
- **B** Add person has only name, title, department, salary, manager. No pay type, hourly rate, start date (shows hired = today), email/phone, employment type. Check: all fields present, start date drives proration and I-9 due date.
- **S** Onboarding tasks are free text with no template; Enter in the field doesn't add the task. Check: "Apply template" adds the standard list with due dates; Enter adds.
- **S** Documents are free text; no upload. Check: attach a PDF, it lists with name and date.
- **S** Tab switch keeps the old tab's body up for 1–6 s (Self-Service took ~6 s), then a blank flash, then content; after saving an I-9 the panel reloaded and jumped to the top. Fix: keep panels mounted / show a skeleton immediately; keep scroll on save. Check: switching tabs shows the new tab's frame within 100 ms; save keeps scroll.
- **P** Page width jumps when the scrollbar appears (use `scrollbar-gutter: stable`).

**Clock**
- **B** Owner-only punching (see blocker 2).
- **S** Double punch refused with raw lowercase text "employee is already clocked in", shown twice (banner + toast), and the dropdown still offers the clocked-in person. Fix: one refusal on the card in words ("Dev is already clocked in since 8:02 AM. Clock out first?"), and show Clock out for that person. Check: second punch shows one message with the time.
- **S** A 1-minute shift shows "0h"; total hours "0". Show h:mm. Check: 1-minute shift reads 0:01.
- **S** No breaks, no missed-punch fix, no weekly timesheet, no export, no time zone (times shown in the browser's zone). Check: each exists with a test (section 7).

**Pay Window**
- **B** Pay ignores hours; runs without preview (blocker 1).
- **S** Pay date field unlabeled; no period dates shown on the run. Check: "Period Dec 1–14 · Pay date Dec 19".
- **S** State tax shows "—" with a note that the rate wasn't supplied, but there is no field to supply it. Fix: state picker with rate, or say "State tax not included" plainly. Check: either the field works or the plain line shows.
- **S** "YTD net paid" → "YTD net (calculated)"; add the plan's line "Estimates from IRS tables for 2026. Check with your payroll provider before paying."
- **S** Stub rows don't open; no PDF/CSV; no void.
- Pass: federal withholding for $1,600 biweekly single = $108.15, SS $99.20, Medicare $23.20, net $1,369.45, all correct against 2026 tables.

**Time off**
- **S** Balance view didn't refresh after approving 2 days (still 15); re-selecting the employee showed 13 (server right, view stale). Check: balance updates within the same render after approve.
- **S** New hire added today gets the full 15/10/5 days; no proration or accrual policy (`timeoff-balance` ~677, fixed `PTO_ACCRUAL`). Check: hire on Dec 17 with 15/yr front-load shows prorated days or accrual per policy.
- **P** Approve/deny icon buttons announce "Confirm"/"Close". Check: aria-labels "Approve Dev's request" / "Deny".
- **P** Pending counter lags one render.

**Back Office (compliance)**
- **B** I-9 full document number stored and shown (blocker 3b). Also offers "Driver's License + SSN Card" as a doc type with the same free number field.
- **S** No I-9 due date on the record (an "Overdue >3 days" counter exists). Check: record shows "Section 2 due Dec 22" from start date, counting business days.
- Pass: policy publish + acknowledge works.

**Hiring Board**
- **S** "Hired" sets a stage only: headcount stays the same, no "add as employee", job stays open. Check: Hired opens a pre-filled hire form; job closes or shows "1 of 1 filled".
- **S** Applicant stages are chips, not a board; no notes or interview dates.
- **P** "1 applicants" grammar.

**Self-Service**
- **B** Impersonation dropdown (blocker 2).
- **S** Pay stub reads "paid 2026-12-19" for a future date; not openable. Check: "Pay date Dec 19 · Net (calculated) $1,369.45", opens as PDF.

**Calculators view ("People ops workbench")**
- **B** Fabricated comp benchmark (blocker 3a).
- **S** Developer labels on screen (compensationBenchmark, turnoverAnalysis, ptoBalance) and a raw "Employee id (PTO)" field; DM / Publish ("Anonymized comp data + federation") / Mint / Retain buttons sit on HR maths. Fix: fold the useful ones into rooms (turnover into Back Office, PTO into Time off); remove Publish/Mint/DM from HR. Check: no camelCase on screen; no publish/mint in HR.

**Labour data view (BLS)**
- **S** Real BLS data (good), but the chart draws a missing month as a drop to 0 (late 2025). Check: gaps render as a break, not zero.
- **P** U-3 shows "4" not "4.0%".
- **S** National macro series only; no occupation × area wage lookup, which is what an owner needs. Check: "Cooks, restaurant · Columbus, OH" returns the OEWS median with series id and year.

**Export**
- **P** Escape doesn't close the Export menu; it stayed open across a resize.

**Phone (500 px)**
- **S** Simulated banner + workspace nav overflow; stat tiles 3×2 push work down; tab strip scrolls sideways; Clock in two screens down under the install banner and bottom bar; stale body shown under the Time Clock tab. Check: at 390 px the worker view shows Punch above the fold, nothing clipped, no sideways scroll.

## 4. Visual direction

One line: replace the dark generic dashboard with the Punch Clock's manila time-card rack on a mid steel grey-green rail, one carbon-blue action colour, a card that stamps IN/OUT only on the server's confirm, and a worker phone view with a thumb-reach punch button.

- **Layout, desktop (1280+).** Left rail 220 px in steel `--pc-steel` with the five rooms (manila labels, inactive `--pc-on-steel-muted`). Main area on `--pc-manila-2`. Rack = grid of time cards 240 × 150 px, 16 px gap, each card: name in display face, role, today's IN/OUT in mono, status chip. Clock room = this week's timesheet grid (people × days), one card open at the right (360 px drawer). Pay Window = run list left, preview/stub table right, totals row in mono, Confirm in carbon. Max content width 1440; nothing under the site chrome.
- **Layout, phone (390).** Worker view: header with name and the live clock (mono 40 px), one Punch button 100% width × 96 px in carbon, bottom of the thumb zone (24 px above the bottom bar), last 3 punches as small stamped lines beneath. Tabs at the bottom: Punch, Time off, Pay stubs, Me. Owner view on phone: rail becomes a bottom bar of 5 icons with labels; Rack becomes one column of cards.
- **Type.** Big Shoulders Display 600 for room titles (32/36 desktop, 26/30 phone) and card names (20/24). Mulish 400/600 for body 15/22, labels 13/18. Sometype Mono 500 for every time, hour total and money (tabular numbers), 15/22; stamp text 18 px uppercase letter-spacing 0.08em.
- **Colour.** Only tokens from `tokens.css`. Carbon `#2B4C9B` is the only action colour (primary buttons, stamps, focus ring at 55%). Secondary text on manila uses `--pc-ink-2 #3A3F3B` (steel on manila fails AA at small size). Refusals and errors in ink with a carbon-outlined card, words first; no red alarm wash. Contrast AA everywhere, checked.
- **Motion.** Stamp: 180 ms scale 1.08 → 1 with a 2° rotate and ink fade-in, played only after the server response; card slide-in 160 ms ease-out; no motion on load. `prefers-reduced-motion`: stamp appears without scale/rotate.
- **Texture.** Faint printed grid on cards (`--pc-manila-3` 1 px lines every 24 px at 40% opacity); punched-hole row on the card's top edge as a CSS mask. No photos.
- **Kill list.** NorthStarFrame, RealtimeDataPanel, DepthBadge banner, .dtu chip in the header, the serif generic header, count badges in tabs.
- **Visual-help repos (all MIT).** `struqapp/struq-design` for token discipline and component audit; `MengTo/Skills` for layout/typography passes; `sickn33/agentic-awesome-skills` for a UI-review skill to run before each PR. `Moh4696/open-3d-skills` and `cloudai-x/threejs-skills` are not needed here (no 3D); skip them for HR.

## 5. Code map

Frontend (`concord-frontend/`):
- Route: `app/lenses/hr/page.tsx` (105 lines). Imports LensShell, DepthBadge, NorthStarFrame, HrHrisSection, HrActionPanel, BlsSeriesExplorer, BlsWageForecast, PipingProvider, useLensNav, useLensCommand, useRealtimeLens, DTUExportButton, RealtimeDataPanel. Views: people / calculators / labor. Focus selector at line 42.
- Components `components/hr/`: HrHrisSection 171 (tab host), HrPeoplePanel 448, HrClockPanel 129, HrPayrollPanel 189, HrTimeOffPanel 160, HrCompliancePanel 461, HrRecruitingPanel 182 (job/applicant actions 34–71), HrSelfServicePanel 276, HrBenefitsPanel 191, HrLearningPanel 211, HrPerformancePanel 186, HrAnalyticsPanel 145, HrActionPanel 272 (Calculators), BlsSeriesExplorer 296, BlsWageForecast 255.
- Organ: `app/lenses/organ/page.tsx` (111 lines); strategic-adds page (Track 5 BLS).
- Registry/merge config: `lib/lenses/manifest.ts` ~3381 (hr `dataTier: 'SIM_GRADE_A'`), `lib/lenses/lens-status.ts` ~297 (organ → paper, wrong) and ~968 (hr product), `lib/destinations.ts` 49 (projects absorbs hr; healthcare absorbs organ), `lib/lenses/lens-registry.ts` ~1610 (organ), `lib/lenses/lens-merge-map.ts`, `components/.../DeprecatedLensNotice.tsx` 25–33, `hooks/useDepthBadge.ts`.
- New (to create): `components/hr/app/punchclock.css` (from tokens.css), `components/hr/app/punchclockFonts.ts`, room components, worker view route.

Server (`server/`):
- `domains/hr.js` (1829 lines): compensationBenchmark ~48 (fabricated formula), turnoverAnalysis ~82, timeoff-balance ~677, recruiting ~808–872 (APPLICANT_STAGES; applicant-advance only sets stage), computeStub ~950, payroll-run ~977, clock-in ~1132, i9-add ~1436 (documentIdentifier up to 60 chars stored in full).
- `domains/organ.js` (1166 lines): org chart, HRIS import, comp rollup, headcount plan, tenure/attrition, snapshots, own employee store.
- Duplicates to settle (plan): org-chart/orgChart, turnoverAnalysis/tenure-attrition, ptoBalance/timeoff-balance, compensationBenchmark/comp-rollup. Unwired actions: employee-detail, department-list, headcount-report, payroll-stub.

Tests (`server/tests/`): hr-add-form-escape-005, hr-build, hr-defense-domain-parity, hr-domain-parity, hr-hris-domain-parity, hr-lens-macros, hr-retain-label, organ-call-epipe, organ-comp-missing, organ-domain-parity, organ-secondary-text-contrast-007.

Specs: `docs/lens-specs/hr-product-sheet.md` (PR 3288), `hr-capability-map.md`, `hr.md`, `organ-capability-map.md`, `organ.md`; `docs/SUPER_APPS_MERGE_MAP.md`; `docs/lens-dossiers/punch-clock/`.

## 6. Open fix tickets (audit/fix-list/fix_tickets.jsonl) and which this dossier closes

HR:
- FIX-hr-001 OPEN salary/email validation → closed by step 3 (hire form).
- FIX-hr-002 FIXED_PENDING_VERIFY export empty → verify in step 15 (exports round-trip).
- FIX-hr-003 OPEN no permanent delete → step 3 (delete with confirm, archive by default).
- FIX-hr-004 OPEN onboarding tasks remain on terminated → step 6 (template onboarding closes tasks on termination).
- FIX-hr-005 FPV Escape/focus, FIX-hr-006 FPV Ctrl+E in input → verify in step 17; Export menu Escape still fails, add to step 1.
- FIX-hr-007 FPV 390 tabs overflow + FAB overlap → still seen; closed by steps 16–17.
- FIX-hr-008 OPEN no directory search → a search box now exists; verify and close in step 3.

Organ (absorbed): FIX-organ-001..007 open (002 CSV export empty, 003 remove without confirm, 004 $0 average comp, 005 arrows, 006 390 tabs clip, 007 contrast) → closed by step 13 (org design on the one store, inside Back Office).

strategic-adds (Track 5 only): of FIX-strategic-adds-001..016, the BLS ones (013 mobile clip, 014 Track 6 showing Track 5, plus any Track 5 data/label tickets) → step 14. Others stay with whichever app takes their track.

New issues from this walk (not yet ticketed): every item in section 3 not listed above. Suggest filing them as FIX-hr-009 onward from that list.

## 7. Build order for Sonnet (smallest first, each with tests)

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

1. **Honest words and small fixes.** "YTD net paid" → "YTD net (calculated)"; stub "paid" → "Pay date"; Pay Window disclaimer line; "1 applicants" plural; time-off approve/deny aria-labels; hours as h:mm; Export menu closes on Escape; U-3 shows "%". Tests: string snapshots; Escape closes menu; 1-min shift reads 0:01.
2. **Remove the fabricated comp benchmark.** Delete the `compensationBenchmark` formula output from the UI (or return "no data" until step 14); remove "market data" wording; remove Publish/Mint/DM from HR's Calculators. Test: no $ figure returned without a source; no publish/mint buttons in HR.
3. **Hire form + validation + delete.** Pay type, rate, start date, employment type, email/phone; validation (FIX-hr-001); archive and permanent delete with confirm (FIX-hr-003); verify search (FIX-hr-008). Tests: invalid email/salary refused; start date saved; delete needs confirm.
4. **I-9 last 4 only.** Form takes doc type, expiry, last 4; server rejects more than 4 characters; migration masks existing `documentIdentifier` to last 4; due date = start + 3 business days shown on the record. Tests: 5+ chars rejected; migration idempotent; due date skips weekends.
5. **Drop the Simulated banner and fix the nav family.** HR manifest tier to user data; HR out of Projects' family in `destinations.ts`; organ → HR in `lens-status.ts` (fix "as a absorbed"). Tests: no banner; registry consistency test that lens-status mergeTarget matches the merge map.
6. **Onboarding template.** Standard checklist with due dates from start date; Enter adds a task; tasks close on termination (FIX-hr-004); document upload. Tests: template applies; terminated employee has no open tasks.
7. **Clock that holds up.** One refusal message with time; Clock out shown for clocked-in person; breaks; missed-punch fix with reason + approval; business time zone setting; weekly timesheet; CSV export. Tests: double punch refused once; break minutes excluded from hours; DST week totals right.
8. **Hourly pay and overtime from approved hours.** Pay type in `computeStub`; hourly = approved hours × rate, OT 1.5× over 40 h/week; 0 hours = $0 with "no hours"; salary prorated by start date; state tax picker or plain "not included". Tests: 45 h @ $20 → $950.00; 0 h → $0; mid-period salaried start prorated; federal table regression ($1,600 biweekly → $108.15).
9. **Pay run preview, confirm, void, stubs.** Preview table before save; status "calculated" not "completed"; void; stub opens; PDF and CSV. Tests: run not saved until confirm; void removes from YTD; PDF has period and pay date.
10. **Time off accrual and live balance.** Policy (accrual per hour or front-load), proration for new hires, balance updates in the same render after approve. Tests: Dec 17 hire prorated; approve 2 days → balance 13 immediately.
11. **Hiring board.** Columns by stage with drag and keyboard move; notes, interview date; Hired opens pre-filled hire form; job closes when filled. Tests: Hired → employee created once; job shows filled.
12. **Worker accounts and phone Punch view.** Invite link, worker sign-in scoped to own records; Punch / Time off / Pay stubs / Me; remove "Sign in as employee"; Punch above the fold at 390 px. Tests: worker A can't read worker B or the owner's data; owner can't impersonate; punch round-trips; 390 px layout test.
13. **One employee store with org design.** Organ actions read/write HR's employees; settle duplicates (org-chart/orgChart, turnover/tenure-attrition, ptoBalance/timeoff-balance, comp-rollup); migrate organ rows; /lenses/organ redirects to Back Office; closes FIX-organ-001..007. Tests: person added in Rack appears in org chart; migration idempotent; average comp not $0.
14. **Labour data that answers the owner.** BLS OEWS occupation × area wage lookup with series id and year; gaps drawn as breaks; comp guidance only from this source; strategic-adds Track 5 tickets. Tests: known series returns median; missing month not drawn as 0.
15. **Exports round-trip.** People, timesheets, pay runs, time off as CSV/JSON; import the same CSV back with a preview (FIX-hr-002 verify). Tests: export → import → identical rows; two accounts isolated.
16. **Punch Clock identity pass** (after owner approval). `punchclock.css` from tokens, fonts module, five rooms on the rail, time cards, stamp motion with reduced-motion off-switch; remove NorthStarFrame, RealtimeDataPanel, DepthBadge, header .dtu chip; panels stay mounted (no stale body / blank flash); `scrollbar-gutter: stable`. Tests: visual snapshots 390/1280/1440/1920; no layout shift on tab or count change; AA contrast check.
17. **Chrome and keyboard pass.** FAB and site chrome clear content at all widths (with PR 3286); shortcuts don't fire in inputs; Escape and focus (verify FIX-hr-005/006/007). Tests: overlap test at 390/1440/1920; Ctrl+E in an input types.
18. **Re-walk** with the three people on a fresh account, a real phone for Dev, and close tickets.

## 8. Finished-product checklist (from LENS_ASSEMBLY_LINE.md)

**Users**
- [ ] 2–4 roles, each with 3–6 jobs that end outside the app, approved by the owner (plan names owner, worker, manager, hiring; owner approval pending)
- [ ] Every job done end to end by an outside tester on a fresh account (this walk: owner jobs partly, worker jobs impossible today; Conclaude not fresh)
- [ ] Real-device checks done by the owner, or named and scheduled (worker punch on a real phone)

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test (hourly pay, OT, self-punch, accrual, CSV import, onboarding template missing)
- [ ] No feature graded only as "exists" (clock, pay run, hiring board exist but don't do the job)
- [ ] What the app won't do is said in the app, with the reason (not yet: no "doesn't move money or file taxes" line)

**First run**
- [ ] A new account opens on a starter or a guided empty state (bare "No employees yet")
- [ ] Stock content ships for every shelf a new user can open (no onboarding template, no policy templates)
- [ ] Every "new" action has a sensible name, type and place (hire form missing pay type and start date)
- [ ] Every empty state says why it's empty and what to do next

**In and out**
- [ ] Every import the jobs need works (no CSV import of staff in HR; organ has HRIS import on a separate store)
- [ ] Every way out round-trips (JSON/CSV export not round-tripped; no stub PDF)
- [ ] Saved work from the old version still loads (needs migrations, steps 4 and 13)

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss (slow tab loads 1–6 s)
- [ ] Edge list per job has tests (double punch, DST week, mid-period hire, 0 hours)
- [ ] Two accounts can't see or change each other's work (and workers can't see each other, step 12)

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px (chrome overlap; tab strip scrolls; punch below the fold)
- [ ] Shortcuts work whatever has focus (Escape on Export menu fails)
- [ ] What the user just made stays on screen after create and save (I-9 save jumps to top; time-off balance stale)
- [ ] The playbook's identity, honesty, kit and rubric gates pass (fabricated comp, Simulated banner, "paid" wording)

**Record**
- [ ] Parity claim cites the role walk
- [ ] Leftover polish in one approved follow-up issue
- [ ] Lessons added to this doc or the template (lesson: check every calculated money figure against its real source)

## 9. Test data left in the Conclaude account

All in HR, private to the account, labelled TEST, dated 2026-12-17:
- Employee "TEST Walk Hourly Crew A" (Line cook, Kitchen, salary field $41,600; HR has no hourly field).
- Onboarding task "TEST walk: food handler card" on that employee.
- Time-clock entry Dec 17, 12:52–12:53 PM UTC for that employee.
- Pay run "TEST walk Dec 1-14" (biweekly, pay date 2026-12-19). Calculated only; no money moves in HR.
- Time off: approved vacation, 2 days from 2026-12-28.
- I-9 record: U.S. Passport, placeholder number "TEST000000", status pending.
- Job "TEST walk Prep cook" (Kitchen, open).
- Applicant "TEST Walk Applicant B" (no email, stage Hired).
- Nothing published, shared, sent, minted or bought. Calculators' DM/Publish/Mint/Retain were not pressed.
