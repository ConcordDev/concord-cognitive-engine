# Lens dossier — Welding

Filed by B9 on the close of the lens's CB-1451 W2 tickets (2026-11-29), in
the CB-1467 template. Sources: the W2 hand-walk of 2026-11-29 against
concord-os.org (Tester account) including the decisive in-window calendar
test, the builder09 empty-state retest the same day, and code read from
main 9ff75eadd2 (`server/domains/welding.js`,
`concord-frontend/components/welding/WeldingOperations.tsx`).

## 1. Purpose

A welding shop's field-service operations lens: job scheduling on a
30-day calendar, quotes and invoices, WPS (welding procedure
specifications) and PQR records, welder certification tracking with
expiry/continuity standing, and welding-engineering calculators (joint
strength, heat input). It presents as "Simulated" in the Trades
workspace; all records are the signed-in user's own shop book.

## 2. Layout map

Route `/lenses/welding` (NorthStarFrame; header actions Export · Share;
workspace nav Trades · Carpentry · Plumbing · Electrical · HVAC ·
Welding · Masonry · Construction · Home Improvement · DIY). Views:
Shop · Calculators. Floating "Open calculators" button (bottom-right).

- **Shop — summary strip**: Active jobs · Completed · Pipeline $ ·
  Outstanding $ · Collected $ · Overdue inv. · Certs at risk.
- **Schedule tab**: 30-day forward calendar (today + 30 days) fed by
  the server `calendar` action; jobs list with per-job edit (JobDetail
  panel: status, scheduled date, duration, crew, notes; Save rides
  `job-update`, Delete rides `job-delete` behind a confirm).
- **Quotes / Invoices tabs**: estimates and invoices over the job book.
- **WPS tab** (`WelderProcedures` + operations): Create WPS form —
  required filler metal, amperage range, thickness range (defaults for
  base metal, joint design, positions, process SMAW, code AWS D1.1);
  Record PQR form — required welder + WPS number.
- **Certs tab**: certification form (welder name, cert type select,
  cert number, process, position, issued by, Issued/Expires date
  inputs); Valid and At-risk counters from `cert-status` (expiry +
  6-month AWS continuity standing).
- **Photos / Codes tabs**: job photos; code-clause reference (AWS D1.1
  etc.).
- **Calculators view**: joint strength, heat input and further
  calculators with per-input validation messages.
- **Export dialog** (shell): "Export as JSON — Full DTU bundle" /
  "Export as CSV — Tabular data"; empty state states "Nothing to export
  yet. This lens has no saved items or records, so nothing was
  downloaded."

## 3. Data

Server domain `server/domains/welding.js`, all actor-scoped via
`wList(s, kind, actor)`: `job-schedule` / `job-list` / `job-update` /
`job-delete`, `calendar` (UTC-anchored day bucketing over
`scheduledDate` + `durationDays`), quote and invoice actions, WPS/PQR
actions, `cert-add` (date-order refusal; name refusal added in the W2
stack), `cert-status` (standing: valid / expiring_soon / expired /
continuity_lapsed), `cert-renew`, `cert-delete`, calculator actions.
Export bundles jobs + quotes + invoices + WPS + PQRs + certs (the walk
exported exactly the 6 records present, in both formats).

## 4. Core actions

- Create a WPS/PQR with valid data; be refused, inline and by name,
  for blank required fields or negative ranges — WORKING ("Ranges and
  temperatures cannot be negative."; submit disabled until required
  fields are present).
- Schedule a job and see it on the calendar — WORKING, proven by the
  decisive test: a job dated 2026-12-05 lands in the Dec 5 cell and the
  list agrees. (The original ticket's date, 2026-11-10, is in the past
  at re-walk time and falls outside the forward 30-day window — window
  design, not the timezone shift the ticket feared; the server
  bucketing is UTC-anchored end to end.)
- Add a certification — WORKING for valid input and for the reversed-
  dates refusal; FAILING at walk time for a malformed welder name
  ("{bad" saved and counted valid); fixed on both sides in the W2
  stack (form check mirroring the dates pattern + `cert-add` refusal).
- Run the calculators with negative inputs — WORKING ("Negative values
  can't be used — enter 0 or more.", submit disabled, result area
  keeps its prompt text).
- Close dialogs with Escape — Share modal and Export menu WORKING;
  the job edit form FAILING at walk time (Close button only); fixed
  in the W2 stack (Escape handler on JobDetail).
- Export — WORKING with records (6 items = 6 records) and WORKING
  empty (builder09 retest: "Nothing to export yet…", no download).

## 5. Check specs

In `~/workspace/cb1451/w2-results.jsonl`: CS-welding-fix-welding-002
(cert form validates the name as well as the dates),
CS-welding-fix-welding-003 (a job appears in the calendar cell of its
own date), CS-welding-fix-welding-005 (Esc closes the job edit form),
CS-welding-nt-welding-export_nothing-082 (empty-state export), in
WALK_CHECKS.md form.

## 6. Known gaps

- **FIX-welding-007 — NOT MEASURED at this seat.** Lighthouse is not
  available in the walk toolset; the ticket's scores (84/86/96/100,
  CLS 0.308) stand unmeasured either way. Observed load behaviour
  showed no visible layout shift or jank (splash overlay, then panels
  arrive without moving the header, summary strip or form).
- **FIX-welding-008 — 390px half unmeasured** at this seat; rides the
  office mobile route. Desktop: workspace nav and all Shop sub-tabs in
  one row, none clipped; the "Open calculators" FAB covers no footer
  links.
- The calendar is forward-only (today + 30 days): past-dated jobs are
  listed but appear in no cell. Recorded as window design from the
  003 evidence, not filed as a defect.

## 7. Redesign notes

- The certification form validated its dates carefully and its name
  not at all — the pattern (validate the fields a previous ticket
  named, leave the rest) is worth a whole-form pass wherever forms
  carry free-text identity fields.
- A job that exists in the list but in no calendar cell reads as lost
  data. If the forward-only window stays, the Schedule tab could say
  so where a past-dated job is listed.
No visual decisions here — look and feel are Ramaj's.
