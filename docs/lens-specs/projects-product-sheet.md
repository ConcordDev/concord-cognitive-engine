# Projects — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** run client work from proposal to paid: plan it in issues and sprints, staff it, track the time, report to the client, and book the appointments a service business lives on.

## 0. Intake

Lenses merged in: `projects` (home), `consulting`, `services`.

| Domain | Actions | Keep / merge / drop |
|---|---|---|
| projects | 106 | Keep. Linear-style issues, sub-issues, relations, labels, custom fields, sprints with burndown, board with swimlanes, command bar |
| consulting | 45 | Keep. Engagements, proposals (templates, sign), time and timers, expenses, retainers, staffing and allocation, profitability, client portal |
| services | 37 | Keep bookings, self-book slots, shifts, staff availability, client profiles, recurring series, waitlist, reminders. Hide `bookingCreatePaymentIntent`, `paymentCapture`, `paymentRefund` until money work is back on (services has the only real Stripe call) |

Duplicates to settle: timers and time logs (consulting, plus HR's time clock and Legal's timers: each app keeps its own, but they share one timer component); invoices (consulting vs Accounting: invoices here are records until money work); scheduling (projects Gantt, services booking grid).

**Overlap with The Cork Wall (board).** Board is the free visual wall; Projects is tracked work with owners, dates and sprints. Projects links an issue to a board card instead of copying the board.

**Bug to fix:** projects `integration-link` shows "Posted to Slack" when nothing was posted. It must say what happened, or be hidden until a real integration exists.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Consultant or small agency | Harvest + Proposify | Win the work | A client asks for a quote | Client signs the proposal | Proposal signed in the portal, engagement created |
| Team lead | Linear | Plan and ship a sprint | A backlog | The client gets the release | Sprint closed, burndown hits zero, carryover listed |
| Agency owner | Float, Harvest Forecast | Staff the people | Three engagements, five people | Nobody is booked at 140% | Allocation view shows each person's load |
| Consultant | Harvest | Track time and bill | Work done this month | Client pays the invoice | Invoice built from time entries, PDF sent |
| Client | Client portal | See progress and approve | Waiting on news | Approves the next phase | Portal shows status; approval recorded |
| Salon, clinic or studio owner | Square Appointments, Vagaro | Fill the book | Open slots this week | Customers arrive on time | Self-book slots, reminders sent, waitlist promoted on a cancel |

Real devices: laptop for planning; phone at 390 px for the timer and for customers booking.

Won't do yet: take payments or deposits (money work); send to Slack or other tools until a real integration exists.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Win · propose | Proposal from template | Must | sections, pricing table, e-sign | 3 templates | `proposal-*`, `proposal-sign` | signed proposal creates an engagement |
| Plan · issues | Issues with sub-issues and relations | Must | status, priority, assignee, labels, custom fields | none | projects issue actions | keyboard: C creates, / searches |
| Plan · sprint | Sprints and burndown | Must | length, carryover, velocity | none | sprint actions | burndown matches closed points |
| Plan · board | Board with swimlanes and WIP limits | Must | group by, WIP | none | board actions | WIP limit warns in words |
| Staff · allocate | Allocation and staffing plan | Must | per person per week, % load | none | `allocation-*`, `staffing-plan`, `utilizationRate` | over 100% shows in red with the number |
| Bill · time | Timer and entries | Must | per engagement, billable flag | none | `timer-*`, `time-log` | timer survives a reload |
| Bill · invoice | Invoice from time and expenses | Must | rate, period, PDF, mark paid | none | consulting `invoice-*` | totals match entries |
| Bill · retainer | Retainers | Expected | hours per month, roll-over | none | `retainer-*` | unused hours roll if set |
| Report · client | Client portal | Must | share, client responds | none | `portal-*` | client sees only their engagement |
| Report · profit | Profitability report | Expected | by engagement, by person | none | `profitability-report` | revenue minus cost matches |
| Book · slots | Booking grid and self-book | Must | services, staff, hours, buffers | none | `bookingGrid*`, `selfBook*`, `staffAvailability` | two customers can't book one slot |
| Book · remind | Reminders | Must | email/SMS timing | none | `reminderSchedule`, `reminderDispatch` | reminder goes out at the set time |
| Book · waitlist | Waitlist promote on cancel | Expected | order, auto-offer | none | `waitlist*` | cancel offers the slot to the first person |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and batch 1–2: not The Cork Wall, not The Production Office, not The Punch Clock.

**A. The Switchboard (recommended).** An old telephone exchange: rows of jacks, patch cords, lamps that light when a line is busy. Every person is a line; every engagement is a jack.
- **Signature: plugging in.** Assigning someone to an issue or an engagement plugs a cord from their line into its jack, only when the server confirms the assignment. A person's lamps show how loaded they are; too many lit lamps means over capacity.
- **Palette family:** bakelite brown, switchboard cream, brass-free steel jacks, one signal teal for the action colour.
- **Type:** Space Grotesk for headings, Public Sans for controls, Martian Mono for times and hours.

**B. The Drafting Room.** Vellum, T-squares and a plan chest; each project is a drawer of sheets. Signature: a sheet gets its revision stamp when the server saves a milestone. Risk: close to The Production Office's paperwork feel.

**C. The Relay.** A relay race: each issue is a baton passed between people. Signature: the baton passes only when the server records the hand-off. Playful, but thin for invoicing and bookings.

## 4. First ten minutes and defaults

First open: "What do you run?" with **Client projects**, **A service business with bookings**, **Both**. The pick sets which rooms show first.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| New engagement | "<client> engagement" | hourly by default | Engagements | the engagement, add people open |
| New issue | title typed | in the open project, backlog | Issues | the new issue |
| New service | "Untitled service" | 30 min, one staff | Bookings setup | the service, hours open |

Empty states: Staffing with no people says "Add people and their hours to see who has room." Booking grid with no services says "Add a service and your hours, then share your booking link."

Selection rules: the open engagement or project stays selected across rooms; a running timer stays pinned in the rail.

## 5. Data, in and out, edges

| In / out path | Round-trip test |
|---|---|
| Issues in from Linear or Jira CSV | statuses and assignees mapped |
| Time out as CSV | hours match the entries |
| Invoice and proposal PDF out | open on a phone |
| Bookings out as .ics, and a public booking link | customer's booking shows in their calendar |

| Job | Edge case | Test or reason |
|---|---|---|
| Book | customer in another time zone | slot shown in theirs, stored once |
| Staff | person on time off (from HR) | shows as unavailable if linked |
| Sprint | issue moved mid-sprint | counts as scope change |
| Portal | client tries another client's link | refused |

## Build plan

1. Owner picks the identity, and confirms services belongs here (it could also stand alone as Bookings).
2. Fix the false "Posted to Slack"; hide payment actions.
3. One shell with rooms: Pipeline (proposals), Work (issues, sprints, board), People (staffing), Time & Billing, Bookings, Portal.
4. Link issues to board cards instead of copying.
5. Redirect `/lenses/consulting` and `/lenses/services`; no domain deleted.
6. Builder walk, then a role walk as an agency owner and as a salon owner.

Reuse: projects' issue engine and command bar, consulting's proposals and portal, services' booking grid.

## Folded lenses

### suffering (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Pain points with severity, frequency, impact, effort and evidence (`pain-list`, `pain-create`, `pain-update`, `pain-delete`, `evidence-add`, `evidence-remove`) | Work, new Discovery tab: the pain board, per project or engagement |
| Feedback import and analysis, promote to a pain (`painPointMapping`, then `pain-create`) | Work, Discovery, Import |
| Priority matrix, severity against frequency (`priority-matrix`) | Work, Discovery, Matrix |
| Themes and auto-clustering (`theme-list`, `theme-create`, `theme-update`, `theme-delete`, `theme-autocluster`) | Work, Discovery, Themes |
| Root-cause analysis and tree (`rootCause`, `root-cause-tree`) | Work, Discovery, Root cause |
| Interventions planned and tracked (`interventionDesign`, `intervention-list`, `intervention-track`, `intervention-update`, `intervention-delete`) | Work, Discovery, Interventions; each can open an issue in Work, Issues, linked back to its pain |
| Snapshots, trends and the report (`snapshot-record`, `trend-view`, `export-report`) | Work, Discovery, Trends; the report can be shared in Portal |

Dropped: the Engine Wellbeing tab and its "Bio age" clock read Concord's own engine metrics (`admin.metrics`, operator only) and go to Mind of Concord; the crisis-lines strip duplicates the Mental Health crisis registry it already links to; the Wikipedia cards on grief, Dukkha and Stoicism belong with Mental Health, not a pain board.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
