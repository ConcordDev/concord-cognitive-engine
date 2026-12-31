# Handoff — Public Safety · The Dispatch Board

Local stacked commit only. **Not ready** until independent audit,
split PR, merge, deploy, and an independent live second walk
(desktop + fresh-load 390px). Buying/selling/payouts not open.

- Stack: built on Aviation `76f530491`; main observed `d940c94da`
  (ls-remote) — stack rebase owed at split/landing.
- Approved look: "The Dispatch Board" — rooms Board · Incidents ·
  Units · Triage · Timeline · Readiness · Quakes, calm light
  CAD-style board, schematic recorded-position map centre, triage
  queue left, units/readiness right, sole dispatch-blue primary.
  Safety line on screen: planning and coordination board — not an
  official emergency service; in an emergency call 911; dispatching
  records an assignment and sends no page, radio call, or
  911-console message.
- Design packet in Git: `design/component-specs/public-safety.md`,
  `design/concept-boards/public-safety.svg` (illustrative),
  `--cn-public-safety-c1…c6` tokens. External design tools
  mirror/backfill, never gate.
- Inventory: 43 actions, 32 wired/surfaced, 11 unsurfaced named
  in dossier §9 (`docs/lens-dossiers/emergency-services.md`).
- Hardening (dossier §9): strict no-coercion inputs, closed
  incidents cannot dispatch/reopen/share, multi-unit clear does not
  resolve while another unit is committed, kind-mismatch dispatch
  named, calculators refuse invented defaults and assign each unit
  once, import re-validates with reciprocal assignment and strips
  unearned provenance, legacy-poison records excluded and counted,
  Calendar claim-before-await dedupe, USGS field sanitisation.
  Cure1 (audit pass1): coherent scope projection everywhere
  (effective assignment incl. mutual coverage, coherence exclusion
  counted), import reciprocity both directions + event provenance,
  export round-trips clean incl. mutual/multi-unit, mutual source
  visibility/close/recall/delete guards + kind naming, USGS unknown
  tsunami/feed window/claim/anon gate, offset-date rollover refusal,
  Calendar throw containment, unrounded readiness bands, last-chief
  guard, kind-mid-assignment/optimize ETA+dup-names/triage honesty.
- Ecosystem counted: Calendar incident follow-up confirmed +
  deduped + verified on the receiving surface; export/import
  deduped. Atlas/Calendar link-only beyond that transfer; Messages
  named not wired.
- No shared menu/top bar/Home/manifest files. Concept binary for
  the PR is held outside the branch (attach at split).
- Residue: full typecheck CI-owed, stack rebase, manifest/Home
  pass, concept binary, street-map tiles/road routing/live GPS,
  SMS/radio paging and 911-console integration (external systems,
  named on the board), member names on agency rosters.
- Cure2 (audit pass2): duplicate record identity excluded+counted
  in the coherent projection (incidents/units/events/shares,
  keep-first; padded ids incoherent), post-close events excluded
  in the projection so export round-trips, dispatchOptimize
  priority-first, quakes-list past-day window + duplicate-id
  sanitisation counted, feed trimmed quake identity; residue
  stored-clear/Calendar strictly-future/consent-revoke commit
  block/agency-delete active-dispatch guard. Detail dossier §9.
- Cure3 (audit pass3): delete removes every record carrying the id
  (no clone resurrection; assigned/covered guards intact), event
  uniqueness after coherence, USGS filter-then-limit with scanned/
  valid counts, canonical duplicate-share resolution across
  projection/commit/recall/close/agency-delete with stand-down
  exit reachability, source-scoped mutual-aid provenance/delete
  guard/share duplicate check; residue optimize kind fields +
  trimmed/indexed assignments, import coherence-before-identity
  claim and dedupe against coherent records only. Detail dossier
  §9 cure3.
- Cure4 (audit pass4): incident/unit identity claimed by the first
  coherent record (uniqueness after coherence, fixed-point coverage
  selection, mutual coverage reads target first-coherent unit);
  canonical share scoring reciprocated commitments only;
  incident-delete pointer clearing scoped to own non-mutual units;
  residue quakes garbage-field row identity. Detail dossier §9 cure4.
- Cure5 (audit pass5): canonical share scoring from target
  first-coherent roster records only (shadow clones score nothing,
  one score per identity, ghost/shadow claims count against);
  incident pointer/potential coverage only from boarding,
  identity-blocked or stood-down units; import reciprocity pool
  includes coherence-excluded partners and imported records land
  ahead of same-id poison; residue quakes complementary partials
  merge stated fields. Detail dossier §9 cure5.
- Cure6 (audit pass6): canonical share scoring credits
  reciprocation independent of share status (reciprocated recalled
  outranks unreciprocated active shadow/ghost duplicate; active
  reciprocated outranks recalled; active-empty outranks
  recalled-empty named); shadow penalty capped below the status
  gap (101 poison clones cannot flip); source incident boards
  open under a recalled canonical record. Detail dossier §9 cure6.
- Cure7 (audit pass7): stand-down under a recalled canonical
  record and recall against a recalled canonical record settle
  every record carrying the share id (also unit-delete of the
  stranded unit and source incident close/delete), so an active
  shadow/ghost duplicate never resurrects when reciprocation
  evidence is removed; earliest recalledAt wins recalled/recalled
  ties; canonical-active cure3 recommit path untouched. Detail
  dossier §9 cure7.
- Cure8 (audit pass8): settlement at import — a landing imported
  unit displacing the roster record reciprocating a recalled
  canonical share (available twin or dispatched pair into its own
  agency) settles every record carrying the share id, so an
  active shadow/ghost duplicate never resurrects when an import
  claims the stranded unit's identity; refused/cross-agency/
  unrelated imports settle nothing, canonical-active cure3
  recommit and cure5 poison-import contracts intact; earliest
  recalledAt decides between non-reciprocated recalled records
  before the shadow-claim penalty. Detail dossier §9 cure8.
