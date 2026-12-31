# Handoff — Agriculture · Field Rows (lens 27 refinement)

Local archive stack only. **Not ready** until independent audit,
split PR, merge, deploy, and an independent live second walk pass
(desktop + fresh-load 390px). Buying, selling and payouts are not
open; cost entries are records and scenarios only.

- Stack: `feature/lens-figma-refine-archive`, base `b90837755`,
  built on Nonprofit head `909a8733f` (queue 26/50 at start).
- Main was `ff5ff89b6` at build start and `3c71a63ac` at close; stack rebase is owed at
  split/landing — do not merge from this stack as-is.
- Approved look: Field Rows (aerial schematic hero with crop-row
  stripes, selected field outlined in tractor orange, one dashed
  line per logged pass, verbatim pass-line caption; rooms Fields ·
  Crops · Livestock · Equipment · Water · Harvest · Certifications ·
  Map once). The concept's satellite photograph and imagery legend
  are deliberately not reproduced: the hero is a labelled schematic
  from records and the greenness layer is a modelled weather-driver
  proxy, never satellite imagery.
- Design packet in Git: `design/component-specs/agriculture.md`,
  `design/concept-boards/agriculture.svg`, `--cn-agriculture-c1…c6`
  tokens. External design tools mirror this packet; they never gate.
- Inventory: 75 actions, 68 wired/surfaced, 7 unsurfaced named in
  dossier §9 (`rotationPlan`, `yieldAnalysis`, `equipmentDue`,
  `analyze`, `field-delete`, `prescriptions-delete`,
  `dashboard-summary`).
- Hardening + contract changes: dossier §9. Named: strict
  no-coercion validation with atomic refusals; no invented
  telemetry/spacing/carrier defaults; tank-mix compatibility never
  inferred; ownership on imagery/greenness/yield-map/soil-grid/
  profit/work-order references; nitrogen splits sum to target and
  applications cannot exceed it; pest bench returns keyword overlap
  with no chemical treatment; unknown-crop yield estimate is
  NOT_COMPUTED; dashboard yield is per harvested acre; import
  projection-validates, strips forged calendar linkage and
  multiset-dedupes exact records.
- Ecosystem counted: Calendar work-order event confirmed + deduped
  (one search hit after two sends); export download verified and
  re-import deduped. Forecast/Atlas/Accounting/Files link-only
  labelled, nothing transfers.
- AUDIT-27 send-back cured by the builder (dossier §9 cure note):
  import allowlist projection with remap-or-strip and forged
  provenance stripped, cumulative acres + shrink guard, field-scoped
  prescription/zone references, atomic calendar claim with completed
  refusal, delete cascades, no invented defaults or enum coercion,
  telemetry freshness/order, yield-map/profit/soil accounting, and
  frontend false-empty error states.
- Proof (builder cure, exact final code): audit probe 48/48,
  builder probe 39/39, cure variant probe 17/17; cure pins 7 server
  + 1 frontend red before the cure; server 220/220 including depth;
  frontend 35/35 across 10 agriculture suites; ESLint touched files
  0 errors; populated TEST walk 24/24 including fresh-load 390 every
  room overflow 0 and zero page errors. Full typecheck CI-owed.
  Independent re-audit next; no self-grade.
- AUDIT-27 pass2 send-back cured by the builder (dossier §9 pass2
  note): bench defaults removed (plan/track/field soil),
  analyze/predict bounds, harvest/trial 1,000 bu/ac cap, import
  ghost-zone prescription skipped whole, telemetry
  future/area-only/speed-zero, stale-board reload banner, soil
  partial merge naming preserved fields, Calendar complete/delete
  during in-flight send cancels and removes the event, plus the
  cheap P3s (empty tank component, zero planting, zone epsilon,
  zero nitrogen split, future import dates, protocol case,
  tiny-field density, imagery/prescription provenance nulls).
- Proof (pass2 cure, exact final code): audit pass2 probe 61/61
  (baseline 26/61), builder probe 39/39, audit27 probe 48/48,
  cure27 probe 17/17, cure pass2 variant probe 28/28; new pins
  8 server + 1 frontend red before the cure; server 228/228
  including depth; frontend 36/36 across 10 agriculture suites;
  ESLint touched files 0 errors (1 pre-existing frontend warning);
  populated TEST walk 25/25 including rotation/season benches and
  fresh-load 390 every room overflow 0, zero page errors (first
  cold-compile attempt timed out and a concurrent rerun
  interleaved its log; clean rerun on warm servers is the record).
  Full typecheck CI-owed. Independent re-audit next; no self-grade.
- Held: manifest/Home label pass, concept binary for the PR,
  geographic map placement (schematic rectangles follow recorded
  acreage; coordinates listed as the geographic basis), unifying
  domain and generic record stores, `prescriptions-delete` control.

## Split instruction

One app per PR. Rebase the stack onto current main first, preserve
both sides on conflicts, re-run agriculture server/frontend suites
and a live walk of affected rooms, include the approved concept
picture, and carry the held list into the PR body. No shared
menu/top bar/Home changes in this lens commit.
