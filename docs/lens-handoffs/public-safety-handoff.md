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
