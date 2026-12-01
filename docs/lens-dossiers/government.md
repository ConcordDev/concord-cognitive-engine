# Lens dossier — Government

## 1. Purpose
A civic-operations sandbox: permits, inspections, fines, FOIA
requests, 311 service requests, voter registration, budgets and
case files for a fictional municipality. The lens states its own
terms on load: nothing here is an official government service and
nothing entered is filed with any authority.

## 2. Layout map
Four civic ops areas, each with its own section row:
- **Oversight** — Caseload (dashboard: Open Permits, Active
  Violations, Budget Utilization, Pending Requests, Emergency
  Readiness, Upcoming Hearings, Revenue Overview, Permits by
  Status), Bills (live Congress.gov feed), Spending (budget
  breakdown), FOIA (request list + "New request"), Alerts (live
  NWS feed), Open data (data.gov CKAN search).
- **Congress** — My reps (lookup), Advocacy, Elections (the voter
  registration form / record + "Withdraw registration"), Meetings,
  Lookups.
- **311 / Permits** — 311 (service-request list + filing form with
  pin-drop or lat/lng), Pin-drop, Permit desk ("Apply for permit";
  rows carry Cancel / Record offline payment / Deny), Inspections
  (schedule form with a Permit combobox; rows carry Pass / Fail /
  Remove), Payments ("Issue fine"; outstanding charges carry
  Remove), Assets, Departments, Routing, Documents, Notices.
- **Case files** — Permits (a separate case-file register with its
  own detailed "New Permit" form), Public works, Code, Emergency,
  Records, Court.
Plus the shared shell surfaces (Export, Lens tools, Activity).

## 3. Data
Server domain `government` (server/domains/government.js). Record
families ride per-user lens state: permits (permits-apply/-pay-fee/
-approve/-deny/-issue/-cancel), inspections (inspections-schedule/
-complete/-delete), fines (fines-delete), FOIA (foia-create/
-delete), service requests (service-requests-create/-assign/
-update-status/-delete), voter registration
(voter-registration-withdraw), departments and routing rules
(each with their own delete). External feeds: Congress.gov bills,
NWS alerts, data.gov CKAN — all read-only. Case-files records are
a separate register from the Permit desk's permits (a desk permit
does not appear under Case files > Permits).

## 4. Core actions
- Apply for a permit and cancel it — WORKING (walked 2026-11-29:
  PMT-2026-000001 created APPLIED, Cancel set it CANCELLED).
- Schedule an inspection against a permit and remove it —
  WORKING (row Remove; the scheduler silently no-ops when the
  Permit combobox is left unselected — see Known gaps).
- Issue a fine and remove it — WORKING (Payments > Issue fine;
  row Remove).
- Draft a FOIA request and remove it — WORKING (row Remove).
- File a 311 request and remove it — WORKING (filing without
  coordinates is refused by name: "Drop a pin on the map, or type
  a latitude and longitude."; row Remove).
- Register to vote and withdraw — WORKING ("Withdraw
  registration" removes the record and returns the form).

## 5. Check specs
CS-government-fix-government-018 (this walk: create + dispose of
all six record types). Sibling specs from the lens's earlier
passes ride the sweep record.

## 6. Known gaps
- **The Spending section crashes the lens render** (sighting,
  2026-11-29, not a seated ticket): error boundary "The government
  lens hit an error", TypeError: Cannot read properties of
  undefined (reading 'toFixed'); recovery does not work and the
  crash repeats after reload. The section's contents could not be
  inventoried.
- Deletes fire with NO confirmation step on any record type
  (inspection, fine, FOIA, 311 — single-click Remove; voter
  Withdraw the same). The fleet's delete genus elsewhere arms an
  inline confirm first.
- Desk permits can be cancelled but never removed: no Delete/
  Remove exists for them, so a cancelled permit (the walk's
  PMT-2026-000001) stays listed permanently.
- The inspection scheduler silently does nothing when the Permit
  combobox is left on "Permit…" — no message tells the user a
  permit must be chosen (and the combobox lists no permits until
  one exists).
- FIX-government-019/-020/-022/-023 are blank rows in the fix
  list (no title, repro or expected); they carry NOTE dispositions
  on this whole-lens walk, no state change claimed.

## 7. Redesign notes
- Two permit registers (Permit desk vs Case files) hold disjoint
  records under the same name — a user cancelling a desk permit
  finds no trace of it in Case files, which reads as data loss
  even though both work as built.
- The four area rows expose 25+ sections flat; the Caseload
  dashboard is the only cross-cutting summary. No visual
  decisions recorded here — look and feel are the founder's.
