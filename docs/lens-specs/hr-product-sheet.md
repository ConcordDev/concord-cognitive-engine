# HR (The Punch Clock) — product sheet

Status: stages 0–5 drafted · last updated 2026-12-17 · builder: open · tester: open

**Identity:** The Punch Clock, from `docs/lens-dossiers/punch-clock/DOSSIER.md` (approved to build; **the look still needs the owner's yes**).

**One line:** hire, pay and look after a small team: the people, the time clock, the pay run, hiring and the paperwork that keeps you legal.

## 0. Intake

Lenses merged in: `hr` (home), `strategic-adds` (Track 5 only), `organ` (org-design half only; the anatomy explorer goes to Healthcare, the self-model panel to Mind of Concord).

| Domain | Actions | Keep / merge / drop |
|---|---|---|
| hr | 65 | Keep all. Wire the four unused ones: `employee-detail`, `department-list`, `headcount-report`, `payroll-stub` |
| organ | 17 | Keep the org-design actions (roster, `hris-import`, `comp-rollup`, `tenure-attrition`, `scenario-*`, `snapshot-*`, `teamComposition`). **Merge the employee store into hr's** so there is one roster |
| strategic-adds | 0 (no domain) | Track 5 (BLS explorer and wage forecast) comes in. The other seven tracks link out. `ContactPreferenceGraph` is not HR and leaves |

Duplicates to settle: hr `org-chart` vs organ `orgChart`; hr `turnoverAnalysis` vs organ `tenure-attrition`; hr `ptoBalance` vs `timeoff-balance`; hr `compensationBenchmark` vs organ `comp-rollup`. Keep the one with real data behind it, point the other at it.

Surfaces: **keep** the 11 HRIS panels, `OrgDesigner`, `OrgAnalysisPanel`, `BlsSeriesExplorer`, `BlsWageForecast`; **merge** them into the dossier's five rooms (Rack, Clock, Pay Window, Hiring Board, Back Office) plus a worker phone view; **drop** the strategic-adds hub page (redirect).

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Owner of a small business | BambooHR | Add a new hire and onboard them | Offer accepted | Person starts on day one with paperwork done | Record exists, onboarding tasks all ticked, I-9 verified within 3 business days |
| Owner | Gusto (math only) | Run payroll | Pay period ends | Owner pays each person the right amount through their bank or payroll service | Stub per person; gross, federal, SS, Medicare match IRS tables; state shown as "not set" when no rate |
| Owner | BambooHR | Approve time off | Request comes in | Person takes the days, schedule covered | Balance drops by the right amount, accrual prorated |
| Crew worker | Homebase | Punch in and out | Arrives on site | Paid for the hours worked | Punch stored by the server, hours on the timesheet |
| Manager | ChartHop | Plan next year's headcount | Budget question | Hiring plan the owner signs off | Scenario saved, cost roll-up matches salaries |
| Owner | Workable (inference) | Hire for an open role | Need a person | Offer sent to the chosen applicant | Applicant moved through stages to Hired |
| Owner | BLS data | Set a fair wage | Writing a job post | Posted pay range | Range cites the BLS series and date |

Real devices: a worker's phone at 390 px for punching (one thumb, gloves on); an owner's laptop for the pay run.

Won't do: move money (no direct deposit; a pay run is "calculated", never "paid", until money work is back on); file taxes; give tax or legal advice. The Pay Window says "Estimates from IRS tables for <year>. Check with your payroll provider before paying."

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Onboard · record | One employee record | Must | role, manager, pay type, start date, documents | none | `employee-*` (one store) | organ import and hr list show the same people |
| Onboard · import | CSV import from BambooHR / Workday | Must | column mapping preview | none | organ `hris-import` | 100-row file imports, errors named by row |
| Onboard · checklist | Onboarding tasks | Must | template, assign, due | 1 starter checklist | `onboarding-task-*` | all ticked → onboarding done |
| Onboard · I-9 | I-9 tracking | Must | document type, expiry, verify, 3-business-day due | USCIS doc list | `i9-*` | expiry sweep flags a card expiring in 30 days |
| Punch · in/out | Time clock | Must | in, out, break, refusal in words | none | `clock-in`, `clock-out`, `timeclock-list` | double clock-in refused, shown on the card |
| Punch · self | Worker punches their own card | Must | account ↔ roster link | none | **new** (dossier question 3) | worker on phone punches only their own card |
| Pay · hours | Hourly pay and overtime from the clock | Must | hourly rate, 40-h federal OT | none | **new** (dossier question 2) | 45 h at $20 → $950 gross |
| Pay · run | Pay run with stubs | Must | period, pay date, stub per person, PDF | none | `payroll-run`, `payroll-list`, `payroll-stub` | stub totals equal run totals |
| Pay · deductions | Benefit deductions in the run | Expected | pre-tax/post-tax | none | **new** | enrolled plan reduces net |
| Time off · approve | Requests, balances, approve | Must | accrual policy, carry-over | 1 policy | `timeoff-*` | prorated accrual for a mid-month start |
| Hire · pipeline | Job post and applicant stages | Must | stages, scorecard | none | `job-post`, `applicant-*`, `interviewScorecard` | applicant moves to Hired |
| Plan · headcount | Org chart and scenarios | Must | drag to reassign, scenario cost | none | organ `scenario-*`, `comp-rollup` | scenario cost = sum of salaries |
| Wage · benchmark | BLS wage data | Must | series, area, forecast bands | 6 presets | `bls-series-lookup`, `laborForecast` | no network → "no data", never a made-up number |
| Comply · documents | Policy docs with acknowledgement | Must | version, who signed | 1 handbook template | `compliance-doc-*` | new version resets acknowledgements |

## 3. Identity

Keep **The Punch Clock** as written in the dossier: manila card stock, one carbon-copy blue, steel grey-green rack, enamel black; Big Shoulders Display / Mulish / Sometype Mono; the **punch** signature (a card stamps IN or OUT only when the server returns the punch, and a refusal shows in words on the card). Add it to the registry when the owner approves the look.

Owner decisions still open (dossier): manila or white card; hourly pay and overtime; worker accounts; scheduling; organ redirect; org design as a view or a sixth room; state tax tables.

## 4. First ten minutes and defaults

First open: the Rack with one **Sample** card the owner can remove, and three buttons: **Add a person**, **Import a roster**, **Run payroll**.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Add a person | name typed first, nothing invented | Hourly by default, Salaried as a choice | Rack, OUT row | their card, onboarding checklist open |
| Import a roster | file name | mapping preview | Rack | the import summary |
| Run payroll | "<period> pay run" | biweekly by default | Pay Window | the new run, stubs listed |

Empty states: Pay Window with no people says "Add someone to the Rack before running payroll." Clock with no punches today says "Nobody's punched in yet today."

Selection rules: the person you opened stays selected across rooms; a pay run never re-calculates after it is saved.

## 5. Data, in and out, edges

Save: a 30-person business is about 15,000 punches a year and 26 runs. Salaries are sensitive: shown only to the owner and roles they choose.

**Sensitive data fix (Must, before ship):** `i9-add` stores the full document number as free text and shows it back in the roster. Store the document type, expiry date and the last 4 characters only; mask the rest everywhere. No SSN or bank fields are added.

| In / out path | Round-trip test |
|---|---|
| Roster in from CSV | BambooHR export imports with no lost columns |
| Stubs out as PDF | totals match the run |
| Pay run out as CSV for a payroll provider | opens in a spreadsheet, one row per person |
| Timesheet out as CSV | hours match the punches |

| Job | Edge case | Test or reason |
|---|---|---|
| Punch | forgot to clock out | shift flagged open next morning, owner fixes it with a note |
| Pay | person starts mid-period | prorated |
| Pay | income over the Social Security cap | SS stops at the cap |
| I-9 | list B + C documents instead of list A | accepted |

Wording fixes: "YTD net paid" → "YTD net (calculated)"; the wage calculator stops calling `compensationBenchmark` "market data" and stops offering to publish it as "Public comp data".

## Build plan

1. Owner answers the dossier questions (hourly pay, worker punches, room count first).
2. Merge the two employee stores; settle the four duplicate pairs.
3. Backend first: hourly pay and overtime, worker-linked punches, a stored pay calendar, the I-9 masking.
4. Build the five rooms and the phone punch view to the dossier look.
5. Redirect `/lenses/organ` and strategic-adds Track 5; no domain deleted.
6. Builder walk, then a role walk as an owner and as a worker on a phone.

Reuse: every `Hr*Panel`, `OrgDesigner`, the BLS panels, the IRS/SSA tables already in hr.js.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
