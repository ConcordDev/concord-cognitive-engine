# The Punch Clock (HR lens): concept dossier

> **APPROVED BY FOUNDER (Ramaj) 2026-12-10 23:12 ET – build per this dossier
> Posted 2026-12-10 23:07 ET with the founder's approval *to post*. The look itself is **not** approved yet. Ramaj (the founder) approves the look. Builders may check this dossier for completeness now. No visual or frontend build until an approval is posted on the bridge.
> Ship plan: The Punch Clock ships as its **own PR**, right after Chambers, and before the batch-of-20 method in GB-1874.

- **Pitched by:** Zuko (the deploy desk)
- **Source Page:** "The Punch Clock: concept test", https://cursor.com/canvas/store-d014e8e3-4536-4850-af5e-cabd18d85e5a/b5a8d4fd-e96a-4e2f-9172-8624ae155709
- **Status:** concept test, not a build. Nothing in the repo changed.
- **Files here:**
  - `DOSSIER.md` (this file)
  - `images/punchclock-a-desktop-home.jpg`
  - `images/punchclock-b-pay-window.jpg`
  - `images/punchclock-c-mobile.jpg`
  - `images/punchclock-d-identity-sheet.jpg`
  - `tokens.json`
  - `tokens.css` (shaped like the repo's identity token files, e.g. `concord-frontend/components/board/wall/wall.css`; the build target would be `concord-frontend/components/hr/app/punchclock.css`)

**What this is.** A concepts-first test on one super app: HR, with the org-design half of Organ and the labor forecasting from Strategic-adds folded in. Four generated screens, the identity direction, and the real actions behind every screen. Every screen below is a picture made from real action names. Anything that is not an existing action is marked "Proposal". All names, times, dates and pay figures in the pictures are made up, and the numbers in the pay run picture are not calculated by the server.

**Sources used for the Page**
- Lens Consolidation List page (entry 2: HR, The Punch Clock; round 2 splits: organ, strategic-adds)
- `docs/LENS_REDESIGN_PLAYBOOK.md` (hard rules, identity registry)
- `~/.zuko/quality/CONCORD-LENS-PRODUCT-STANDARD.md`
- `concord-frontend/app/lenses/hr/page.tsx` and `components/hr/*` (Clock, TimeOff, Payroll, People, Recruiting, Compliance, Analytics panels)
- `concord-frontend/app/lenses/organ/page.tsx` and `app/lenses/strategic-adds/page.tsx` (Track 5, labor)
- `server/domains/hr.js` (65 registered actions) and `organ.js` (17), read at the Mac's working tree

---

## The direction

| | |
|---|---|
| **App** | HR, identity name **The Punch Clock**. Route `/lenses/hr`. Folds in the org-design half of Organ (route `/lenses/organ`) and Track 5 (labor forecasting) of Strategic-adds. The other seven Strategic-adds tracks link out to their own lenses. |
| **Backend** | hr 65 actions + organ 17 actions = 82. Both domains stay registered. Free outside source already wired: US Bureau of Labor Statistics (`hr.bls-series-lookup`, `hr.laborForecast`, six curated series). |
| **Job** | Hire, pay and look after a small team: the people, the time clock, the pay run, the hiring pipeline and the paperwork that keeps you legal. |
| **Reference** | BambooHR for the HRIS (the HR map's parity target). The time clock and mobile punch borrow from Homebase (inference). |
| **Who it's for** | A small business owner or manager, and the crews they run: Pops Perez's foreman crew, a studio with a few staff, a creator collective that has started paying people. Workers use the phone view, mostly to punch. |
| **Mood** | A shop-floor time clock. Manila time cards in a steel rack, a rubber stamp that prints the time in carbon-copy blue, an enamel-black wall clock. Plain, fair and a little proud. Nothing is hidden, and every number belongs to someone. |
| **Signature: the punch** | Every person is a manila time card in the rack. `clock-in` prints the time onto the card in carbon blue, and the card moves to the IN row, **only when the server returns the punch**. `clock-out` prints OUT and moves it down. A refusal (for example "employee is already clocked in") shows on the card in words, and nothing is stamped. Cards also change slots when `timeoff-approve`, `onboarding-complete` and `applicant-advance` confirm: approved leave moves a card to the OFF slot, a hire moves a card from the Hiring Board to the Rack. |
| **Type** | **Big Shoulders Display** for rack labels and names on cards. **Mulish** for controls. **Sometype Mono** for times, hours and pay. |

### Palette

| Colour | Hex | Role |
|---|---|---|
| Manila | `#E8D5A3` | card stock, the main surface |
| Carbon-copy blue | `#2B4C9B` | the one action colour: stamps, primary buttons |
| Steel grey-green | `#5E6B63` | rack, rail, secondary text |
| Enamel black | `#1C1C1A` | ink, clock case |

---

## A. Home: Today on the floor

![Desktop home of The Punch Clock: dark steel rail with five rooms, a time-card rack with eight manila cards stamped in blue with IN and OUT times, a wall clock and a Waiting on you list](images/punchclock-a-desktop-home.jpg)

*Desktop home. The rack is the roster; the blue stamp is the one accent.*

| On the screen | Real action behind it | Status |
|---|---|---|
| Eight cards in the rack, one per person | `hr.employee-list`, `hr.timeclock-list` (open shifts and entries) | Exists. The page today shows these in separate tabs |
| Blue IN / OUT stamps on the cards | `hr.clock-in`, `hr.clock-out`, `hr.timeclock-list` | Exists |
| IN row and OUT row | Derived from open shifts (an entry with no clockOut) | Exists as data; the two-row rack layout is a Proposal |
| Waiting on you: time-off requests | `hr.timeoff-list` (status 'pending'), `timeoff-approve` | Exists |
| Waiting on you: I-9 due | `hr.i9-list`, `hr.i9-status` | Exists; the 'due Friday' rule is a Proposal until the I-9 record's deadline field is confirmed |
| Waiting on you: payroll run | `hr.payroll-list`, `hr.payroll-run` | Exists; 'Friday' needs a pay calendar, which is a Proposal (payroll-run takes a payDate, nothing stores a schedule) |
| Wall clock | Browser clock. Decoration only | Not an action. It must not carry any number that looks like a server result |
| Five rooms in the rail: Rack, Clock, Pay Window, Hiring, Back Office | Maps the current 11 HRIS tabs plus Calculators and Labor data views | Proposal: new information layout |

---

## B. The Pay Window: run payroll and read the stubs

![Desktop Pay Window screen: a biweekly pay run table with gross, federal tax, social security, medicare, a state column showing dashes with a note, and net; hours strip on the left; a perforated pay stub with a blue PAID stamp on the right](images/punchclock-b-pay-window.jpg)

*The pay run on one sheet: table, hours strip, and one stub.*

| On the screen | Real action behind it | Status |
|---|---|---|
| Header: biweekly, period label, pay date, Run payroll button | `hr.payroll-run` (frequency weekly, biweekly, semimonthly or monthly; periodLabel; payDate) | Exists |
| Rows: gross, federal tax, Social Security, Medicare, net | Stub fields returned by payroll-run: grossPay, medicare, totalDeductions, netPay and the tax columns; federal tax comes from the IRS standard deduction table for the pay-date year | Exists. The numbers in the picture are invented, not server output |
| State column shows a dash and a note | payroll-run returns state tax as null when no stateTaxRate was supplied, and the panel already explains it in words | Exists. Keep this: a missing number is shown as missing, never as zero |
| Totals row with a double rule | The run's totals (gross, tax, net) from payroll-run | Exists. Show the double rule only when the server returns the totals |
| One perforated pay stub | `hr.payroll-stub`, `hr.payroll-list` | Exists |
| Blue PAID stamp | No paid status found on a run in the code read | Proposal. It would be a new status; until then a run is only 'run', not 'paid' |
| Hours strip beside the table | `hr.timeclock-list` gives hours per entry | Exists as data, but **payroll-run does not use it**. It pays annual salary divided by the number of periods. Showing hours next to pay would imply hourly pay that the server does not compute. See open questions |
| Benefits and deductions | `hr.benefit-plan-add`, `benefit-plan-list`, `benefit-enroll`, `benefit-enrollment-list`, `benefit-waive` | Exists, not drawn here; belongs on a second tab of the Pay Window |

---

## C. Phone: the worker's punch

![Mobile worker screen: a manila weekly time card with stamped in and out times, a large blue PUNCH OUT button, time off balance and next pay date, and a four-tab bar: Punch, Time off, Pay stubs, Me](images/punchclock-c-mobile.jpg)

*Phone view: one thumb-sized punch, this week's card, and the two numbers a worker asks about.*

| On the screen | Real action behind it | Status |
|---|---|---|
| PUNCH IN / PUNCH OUT button | `hr.clock-in`, `hr.clock-out` | Exists. Today clock-in takes an employeeId picked from the owner's roster, so a worker punching their own card needs the worker linked to a roster entry. No such link was found in the code: **Proposal** |
| This week's time card with stamped times | `hr.timeclock-list` | Exists |
| Time off balance | `hr.timeoff-balance`, `hr.ptoBalance` | Exists |
| Next pay date | No stored pay schedule | Proposal (same gap as the home screen) |
| Time off tab: request leave | `hr.timeoff-request`, `timeoff-list` | Exists |
| Pay stubs tab | `hr.payroll-stub`, `hr.payroll-list` | Exists |
| Me tab: contact details, acknowledgements | `hr.self-service-summary`, `self-service-update`, `compliance-acknowledge` | Exists |
| Location check on punch (geofence), offline punch queue | Nothing in hr.js | Proposals. Offline would need a queue that stamps only when the server confirms, which fits the rule, but it delays the stamp and must be shown as 'waiting' |

The kit's 390px layout, 44px controls and tab strip apply. One more rule for this screen: the stamp and the card move only on the server's reply, so on a weak signal the button shows 'sending' and then the reason if it fails.

---

## D. Identity sheet

![Punch Clock identity sheet: four colour swatches with hex codes, three type specimens, six thin-line icons and a time card beside a steel rack](images/punchclock-d-identity-sheet.jpg)

*Palette, type, icons and the card and rack textures.*

Iconography is thin-line, one weight, in enamel black, with carbon blue only on the active room. Icons: time card, rack slot, rubber stamp, wall clock, pay stub, org chart. Textures: fine manila grain, a printed day grid on each card, and a pressed rubber-stamp edge on every time stamp. Corners are small and square, like a card, not pill-shaped.

---

## Rooms and what moves in

The five rooms: **Rack, Clock, Pay Window, Hiring Board, Back Office** (plus the worker phone view).

Today HR is one page with three tabs (People hub, Calculators, Labor data) and an 11-tab strip inside the first. Organ is a separate page for org design. Strategic-adds is a hub of eight tracks and only Track 5 is HR. The Punch Clock makes these one app.

| Room | From HR (65 actions) | From Organ (17 actions) | From Strategic-adds |
|---|---|---|---|
| **The Rack** (people) | employee-add, -list, -update, -detail, -offboard, -delete; department-list, org-chart, headcount-report; onboarding-task-add, -list, -complete; hr-document-add, -list; review-create, -list; goal-set, -list, -update-progress | orgChart, teamComposition, communicationFlow, roster-set, roster-list, employee-upsert, employee-remove, reassign, hris-import, comp-rollup, tenure-attrition, scenario-create, -list, -delete, snapshot-capture, -list, -diff | None |
| **The Clock** (time) | clock-in, clock-out, timeclock-list; timeoff-request, -list, -approve, -balance; ptoBalance | None | None |
| **Pay Window** | payroll-run, -list, -stub; benefit-plan-add, -list; benefit-enroll, -enrollment-list, -waive; compensationBenchmark | comp-rollup (also useful here) | None |
| **Hiring Board** | job-post, job-list; applicant-add, -advance, -list; interviewScorecard | scenario-create (open reqs on top of the roster, fully loaded cost) | None |
| **Back Office** | i9-add, -list, -verify, -reject, -everify-submit, -document-attach, -status; compliance-doc-add, -list, -acknowledge, -status; course-add, -list, -assign, -progress, -assignment-list; workforce-analytics; hr-dashboard; turnoverAnalysis | tenure-attrition (flight-risk overlay) | Track 5 labor forecasting: laborForecast and bls-series-lookup, which HR already owns. The BLS explorer and wage forecast components already live in HR |
| **The Worker view** (phone) | clock-in, clock-out, timeoff-request, timeoff-balance, payroll-stub, self-service-summary, self-service-update, compliance-acknowledge | None | None |

Overlaps to settle in the audit: HR's `org-chart` and Organ's `orgChart`; HR's `employee-*` and Organ's `employee-upsert` and `roster-*`; HR's `turnoverAnalysis` and Organ's `tenure-attrition`; `ptoBalance` and `timeoff-balance`. Both domains stay registered, so no data moves. Strategic-adds' other tracks (Sovereign API Hub, Burnout + Focus, Adaptive Learning, Hazards, Misinformation, Contacts, Go-live) are not HR and keep their own homes. Organ's other two meanings (Concord's self-model and anatomy) do not appear in organ.js; the self-model half is for Mind, as the list says, and needs its own action search.

---

## Findings

1. **payroll-run is salary divided by periods and ignores the clock.** `hr.payroll-run` pays annual salary divided by the number of pay periods. Hours from `hr.timeclock-list` are not used. There is no hourly pay, overtime or timesheet feeding the pay run today.
2. **There is no worker self-punch.** `hr.clock-in` / `hr.clock-out` take an employeeId picked from the owner's roster. No link between a worker's own Concord account and a roster entry was found.
3. **There is no scheduling.** No scheduling or shift action exists in `hr.js`.
4. Other gaps named on the Page: no stored pay calendar ("next pay date", "payroll run Friday"), no "paid" status on a payroll run, no geofence or offline punch queue, and the I-9 deadline field is unconfirmed.

---

## Why it is distinct from the shipped identities

| Identity | Its look | The Punch Clock is different because |
|---|---|---|
| The Cork Wall (board) | Cork brown with speckled grain, masking-tape column headers, cream ruled index cards with a red top rule, washi tapes. Cards are pinned. | Nearest neighbour: both are cards on a wall. The Punch Clock has no cork, no tape and no red. Its cards are tall printed time cards that sit in steel slots, and its accent is a blue stamp, not a pin or tape. |
| The Stall (retail) | Chalkboard green-black, wood, brass, receipt paper, tomato. Courier Prime till roll. | Second nearest, on the dark green rail and the mono type. See the drift note below. The Punch Clock is manila with steel and has no wood, brass, chalk or roll paper. |
| The Auction House (market) | Oxblood band on cream catalogue paper, brass rules, red wax stamp. Cormorant Garamond. | Manila not cream, blue not oxblood, steel not brass. A time stamp on a card, not a wax stamp on a sale. No serif at all. |
| The Reading Room (education) | Library green and mahogany, brass plates, typewritten cards. | Mid steel grey-green, no wood, no typewriter, and the cards are printed grids. |
| Chambers (law, concept test) | Silk black rail, white paper, pink ribbon, Crimson Pro. | Manila not white, blue not pink, a stamp not a ribbon, steel not silk, and a condensed sans not a serif. |

> **Drift to fix.** In every desktop picture the rail rendered much darker than the specified steel grey-green (#5E6B63), nearly enamel black with a green cast. That moves it toward The Stall's chalkboard and the Reading Room's green. In a real build the rail stays mid steel grey-green, and enamel black is kept for ink and the clock case. The mono face also rendered closer to a Courier than to Sometype Mono (and The Stall uses Courier Prime), so the build must load the real font. Image models do not hold a palette or a font exactly.

---

## Current page cleanup notes

What the current HR page does that the playbook's hard rules forbid or the new app should drop:

| Today | What happens in the app |
|---|---|
| Page wraps the body in NorthStarFrame (crumb, subtitle, tab bar, CTA 'Add a person') | Out. The rail and the rack are the app's own chrome. 'Add a person' becomes an empty slot in the rack. |
| RealtimeDataPanel at the bottom of the page | Out of the body. Live state shows up as the cards themselves. |
| DepthBadge beside the title | Out of the body. |
| The file comment says no LiveIndicator: the lens's manifest declares a simulated tier, and a LIVE pill would contradict it | Open: check what the manifest tier should be now. The time clock, payroll and I-9 actions look real, so the tier may be stale. Do not show a LIVE claim until it is confirmed. |
| People hub has 11 tabs in a strip on top of the page's own 3 tabs | Five rooms. The 11 HRIS tabs and the Calculators tab (compensationBenchmark, turnoverAnalysis, interviewScorecard, ptoBalance) move into the rooms that use them. |
| Labor data is a separate tab, and Strategic-adds has a second copy of the idea under Track 5 | One place: Back Office, Labor outlook. Strategic-adds' labor tab redirects here. |
| Org design lives on `/lenses/organ` | A view in The Rack. `/lenses/organ` redirects to the HR app (route target to confirm). |
| DTUExportButton in the header | Keep the export, in the app's own style. |
| Panels use lensRun and refresh the whole list after each action | Fine for now. The rack should update the one card that changed when an action returns, and roll back with the server's reason on failure. |

---

## Quality bar check

| Rule | What the concept does | What the build must still do |
|---|---|---|
| Only the left bar and top bar are shared | The Punch Clock draws its own rail, rack and body | Remove NorthStarFrame, RealtimeDataPanel and DepthBadge from the body as above |
| Every motion is tied to a server event | A stamp prints and a card moves only on clock-in, clock-out, timeoff-approve, onboarding-complete or applicant-advance returning ok | Show a pending state while the call is in flight. No optimistic stamp. A refused punch shows the server's reason on the card |
| No number without a source and uncertainty | Hours, gross, tax, net and balances appear | Use the kit's SourcedNumber. Payroll federal tax cites the IRS table year the server used. State tax stays a dash with the reason while no rate is supplied. The wall clock is decoration only |
| Product Standard: complete core workflow | People, time, pay, hiring and compliance each have a room | Check the 12 requirements per room. Not drawn here: import and export, collaboration, notifications, and the review and goals screens |
| Honest scope | Pay is salary based. Hours are shown beside it only as time-clock data | Decide before the build whether hourly pay and overtime come from the clock. Today they do not, and a screen must not suggest otherwise |
| Standalone and ecosystem | HR works alone | Ecosystem links to propose: hire a creator from Concord's directory, publish a job to the marketplace, pay run to Accounting (waits for Claude's money work) |

> **Money.** The Pay Window moves no money today. payroll-run computes stubs and records a run. If the founder wants payment to be paid out from Concord, that is Claude's money-path work, and the Pay Window waits on it. The concept is safe to approve now; the PAID stamp and any payout belong to that later step.

---

## Open questions for the founder

1. **Card signature.** Does the time card and stamp work as the signature? It is the one idea that makes this read as a shop-floor tool, not another HR dashboard. The risk is that manila and a rubber stamp feel old-fashioned to some users. The alternative is a clean white card with the same blue stamp.
2. **Hourly pay / overtime / timesheets.** Today payroll-run pays annual salary divided by periods and ignores the time clock. Should the build add hourly employees, overtime rules and a timesheet that feeds the pay run? The crews and Pops Perez's foreman work would need it, and it is new backend work (a Proposal).
3. **Worker accounts.** clock-in picks an employee from the owner's roster. Should workers have their own Concord account linked to a roster entry so they punch their own card from the phone? Without this the phone view is a manager's tool.
4. **Scheduling.** There is no scheduling action in hr.js. A schedule room (who works when) in this app, or leave it out for now?
5. **The organ redirect.** Does `/lenses/organ` redirect to the HR app, or stay as a deep link into The Rack's org view?
6. Organ's org design (scenarios, snapshots, compensation roll-up) is deep work. Does it sit as a view inside The Rack, or get its own sixth room?
7. Five rooms or six? Rack, Clock, Pay Window, Hiring, Back Office. Performance reviews and goals sit in the Rack today and might deserve a room of their own.
8. Payroll tax. Federal tax comes from an IRS table. State tax is empty unless a rate is given. Is a state-by-state table in scope for the first build?

(Items 1 to 5 are the open questions listed for this post: card signature, hourly/overtime/timesheets, worker accounts, scheduling, the organ redirect.)

---

## Cost of this test

| Item | Count |
|---|---|
| Images generated | 4 (home, pay window, phone, identity sheet), no retries |
| Image notes | Each picture is usable. Three visible flaws are logged above: the dark rail, the mono face, and the invented figures |
| Reads on the Mac (read-only) | Six short command batches: the HR page and panels, hr.js and organ.js action names and the payroll and clock handlers, the playbook's rules and identity registry |
| Pages read | The Chambers page, the Lens Consolidation List page |
| Page | The source Page linked at the top |

Plan usage is not on the Page. The parent reads the meter before and after this run.

---

## Next steps if the founder approves the direction

1. **Answer the questions.** Mainly hourly pay, worker punches and the room count.
2. **Audit pass.** Step 1 of the playbook: confirm each action name against the server, settle the overlaps between hr and organ, check the manifest tier, and list the dead surfaces on the HR, Organ and Strategic-adds pages.
3. **Backend gaps first.** Step 3: any of hourly pay, worker-linked punches, a pay calendar and a paid status that the founder wants must be built as real actions, with tests, before any screen shows them.
4. **Builders build to this look.** One PR for HR with Organ's org design and the labor outlook folded in, with desktop and phone screenshots, old Organ and Strategic-adds labor links redirecting, and no domain deleted. Money payout waits for Claude.

**Reminder: APPROVED BY FOUNDER (Ramaj) 2026-12-10 23:12 ET – build per this dossier
