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

## 8. Redesign build — The Town Clerk's Vault (approved concept, 2026-12-22)

Local held build. Rooms once: Oversight · Congress · 311/Permits ·
Case Files · Open Data. Municipal record-book vault: archival
paper/limestone, vault-green spines with gilt labels, brass index
tabs, deep civic green sole action, red only for overdue/violation
flags; existing font stacks (no new font). Open bound register
spread is the Case Files hero: index of record books with counts
that reconcile to the register, one search home, ruled register
rows with mono record numbers, stamp chips (Received / In review /
Waiting on you / Closed) derived from real practice-record status,
queue bar whose segments sum to the register total (closed-this-
week labelled as a subset), pagination Showing X–Y of Z, selected
entry detail, SANDBOX + "LOGGED — practice copy" stamps.

- Sandbox honesty prominent: "Practice space — not an official
  government site. Nothing here is filed with any agency." 311 is
  prepare-only ("not a filing with your city or county 311",
  review/send yourself officially); FOIA is draft-only, never sent;
  voter registration is a practice record (do-not-enter-real-DOB
  warning, name/address/DOB never shown in register or export);
  permits/inspections/fines/meetings/documents are practice copies;
  typed document signature is a fingerprint record, not a legal
  e-signature; notification subscriptions record preference only,
  vault sends no email/SMS.
- Substrate wired: departments + routing rules (auto-assign),
  311 create/assign/status/delete, permits apply/offline-fee-record
  (no card charged)/approve/deny-with-reason/issue/cancel,
  inspections schedule/pass/fail/delete (past scheduled = overdue
  flag agreeing with In review stamp; failed = red flag), fines
  record/delete, assets + maintenance, FOIA draft/delete,
  notifications list/mark-read/subscribe, advocacy record/delete,
  meetings schedule/minutes/delete, documents publish/sign/delete.
- External facts sourced-or-plain-unavailable: representatives and
  bills from api.congress.gov (key-gated refusal shown, nobody
  invented), USAspending federal budget functions with fiscal year
  + YoY real-or-null, NWS alerts by coordinates, Google Civic
  elections/polling (key-gated, no hardcoded calendar), data.gov
  dataset search/ingest with provenance stamp (ingest ready for DTU
  create, not claimed created).
- Export `concord-townclerk-vault` JSON strips contact details,
  dates of birth and payment secrets (nested arrays projected
  field-by-field); import dedupes by natural key (same file twice
  adds nothing), wrong-kind refused, and paid/approved/issued/
  signed/minutes-published stamps downgrade on import — stamps
  never mint from a file edit and must be re-earned here.
  Calendar hearing reminder from a meeting confirmed+deduped;
  Files via export download counted. Council/Wallet/Local
  link-only; fees in Wallet, payments not open.
- Unsurfaced named: online payment checkout/intent/confirm/refund
  (record only; payment ledger read-only), pin-drop map reporter,
  old case-file artifact registers (Permit/Public works/Code/
  Emergency/Records/Court panels unmounted, records preserved —
  the two-permit-registers confusion in §7 is resolved by one
  register over the permit-desk records), artifact bench
  calculators (permit timeline, violation escalation, resource
  staging, retention, budget/citizen/compliance/docket/export/
  fee/fine/milestone/permit-fee/inspection-schedule/redaction/
  hearing), notification sending. Manifest/Home label held.
- **Not ready:** push choice after Home/stack, merge/deploy,
  independent live second walk desktop + fresh-load 390px.

## 9. Figma-refine pass — lens 23/50 (2026-12-28)

Concept board first (illustrative labelled, desktop + 390
overflow 0); component spec, SVG board and design tokens under
`design/` (public-safe). Archive redesign patch applied 3-way
cleanly onto current main (no conflicts); hardening on top:

- Inventory: 86 government actions. UI wires 48. Unsurfaced 38,
  named here with where they belong: list/read companions the
  board already aggregates (advocacy-list, assets-list,
  departments-list, documents-list, fines-list, foia-list,
  inspections-list, meetings-list, notifications-list,
  permits-list, routing-rules-list, service-requests-list,
  voter-registration-status, advocacy-bill-tally,
  dashboard-summary — Oversight/Congress rooms if surfaced);
  meetings-set-agenda (Congress meetings); notifications-emit
  (internal status writer, not a user surface); money actions
  payments-checkout, payments-create-intent, payments-confirm,
  payments-refund, payments-list (record only, ledger read-only
  in the vault; refund now records only on Stripe proof);
  artifact bench calculators permitTimeline, violationEscalation,
  resourceStaging, retentionCheck, budget_report,
  citizen_impact_report, compliance_check, docket_report,
  export_record, fee_collection_status, fine_calculation,
  milestone_update, permit_fee_estimate,
  permit_inspection_schedule, redaction_review, schedule_hearing
  (old case-file artifact registers, unmounted, records
  preserved).
- Privacy: signed-out/anon/guest identities never read the
  legacy anonymous bucket — per-user lists return empty, board
  is the honest empty register, export/import/calendar and all
  writes refuse; board/export use allowlist projection so
  contact, date-of-birth, payment and arbitrary legacy extra
  fields never travel; voter name/address/DOB stay off board
  and export.
- Strict, no coercion: coordinates in range, amounts, ISO
  calendar dates (2026-02-30 refuses), enums, text types and
  caps across 311/permits/inspections/assets/fines/meetings/
  voter/documents/advocacy/notifications/departments; duplicate
  department and duplicate document signer refuse; deleted
  department routing rules are removed so nothing auto-assigns
  to a missing department.
- Terminal states: closed 311 requests, issued/denied/cancelled
  permits, completed inspections and published minutes cannot
  change state; permit approval only from applied/under-review;
  duplicate pending payment checkout refuses.
- External feeds validate before any network call and fail
  plainly — no operator-key names, private addresses, hostnames
  or raw upstream bodies in errors; figures are sourced or the
  feed is plainly unavailable, never invented.
- Bench calculators refuse fabricated defaults and invalid
  inputs (missing base fine/violation count, negative amounts,
  unknown types/stages/case types, invalid dates); empty
  redaction review is "unchecked", never cleared; export_record
  withholds sensitive fields and labels the practice copy;
  final inspection stage does not wrap to footing; estimates
  carry illustrative-basis notes.
- Import allowlists and validates every row (status/amount/
  date/coordinate/enum), strips secrets and extra fields,
  dedupes by natural key, refuses unknown/non-array/over-cap
  (>500 per section) and oversized files instead of silently
  truncating.
- UI: no prefilled coordinates or state codes, strict numeric
  parsing in forms (empty/abc never coerces), dirty-form guard.
- Contract updates named: external not-configured errors no
  longer name operator key variables; alerts failure is a plain
  refusal instead of a fallback result carrying the raw error;
  payments-refund is async and records only on Stripe refund
  proof (unverifiable legacy payments refuse); bench
  permit_inspection_schedule returns proposedDate/next-stage
  (final = complete, no fabricated booking), redaction_review
  empty = unchecked, export_record withholds sensitive fields,
  dashboard avgResolutionDays null when nothing resolved.
- Not ready: independent audit, split PR, merge, deploy,
  independent live second walk (desktop + fresh 390). Record only.
