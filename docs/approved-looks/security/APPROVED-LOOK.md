# Security — The Night Watch Desk (draft, pending approval)

Concept: `concept-nightwatch.webp`
Identity picked: A — Night Watch Desk (Ramaj, 2026-12-22 17:55 ET)
Status: PENDING Ramaj approve/change. No code.

## Source basis
No product sheet; pitched from `docs/lens-specs/security.md` real features:
Dashboard, Incidents, Assets, Patrols, Surveillance, Access, Threats;
asset inventory, vulnerability/CVE tracking (CVSS severity, KEV flag,
affected assets, remediation workflow), incident trend/escalation,
threat matrix/assessment, patrol coverage, evidence chain-of-custody,
risk/posture dashboard, live CVE feed, SIEM ingestion/correlation,
playbook incident response, alert rules, CVE-to-asset matching,
badge/access audit, camera tiles, EPSS/IOC enrichment.

## Layout
Watch-log hero filling the workspace except slim top bar + icon rail —
deep blue-charcoal desk, parchment log page, brass-lamp warmth, soft
amber primary. Distinct from Database Card Index (no oak drawers, cream
catalogue cards, or ink-navy query screen). Rooms once:
Dashboard · Incidents · Assets · Patrols · Surveillance · Access · Threats.

- Left aggregate: Tonight at a glance — open incidents 18
  (4 investigating + 9 contained + 5 awaiting review = 18), assets
  watched 248, open vulnerabilities 36 (6 high + 18 medium + 12 low),
  patrol rounds 12 of 14; Needs a person list with
  "+15 more — search to narrow", no face wall.
- Centre hero: Watch log timeline of confirmed entries (round clocked,
  access anomaly reviewed, incident contained, CVE matched to assets).
  Signature caption: "An entry is written only when an event is
  confirmed — nothing is logged on a guess." Incident playbook strip
  Assign → Investigate → Contain → Resolve with sole amber
  "Continue playbook".
- Right rail: Threats & CVEs matched to assets (KEV in words),
  Surveillance 2x2 camera tiles (Gate/Lobby/Yard/Server corridor),
  Access badge events + anomalies to review, Evidence chain of custody
  Sealed → Logged → Handed over.
- Calm throughout: severity in words, no red alarm walls, no
  fearmongering, no hacker neon. Honesty line: "Calm by default —
  severity in words, evidence attached, no alarm theatre."
- Ecosystem: Atlas sites · Calendar shifts · Messages on-call ·
  Files evidence.

## Render nits (do not reproduce)
- Invented date (Tue 14 May), names/accounts (J. Ellis, j.morgan, NW),
  badge number, checkpoint/site names, incident/CVE ids, camera
  timestamps, evidence times — all illustrative, from server records
  in build.
- State contradictions: access anomaly "reviewed" in log yet still in
  Needs a person / 2 anomalies to review; incident "contained" in log
  yet playbook sits at Contain and queue says "awaiting review" —
  one state per incident in build.
- Handwritten "finishing entry…" with pen implies an unconfirmed entry
  being written — signature is confirmed-only; in-progress rounds show
  as a plain pending row, never inked into the log.
- Amber used beyond the sole primary (tab underline, icons, markers)
  and a green status dot — one action colour in build, status in words.
- Surveillance tiles are stock-photo-like; real tiles only from a
  labelled camera source, honest empty state otherwise.
- Decorative signature scribble and lamp doodle on the log page;
  counts/times illustrative and must reconcile from server state.
Night Watch Desk approved Ramaj 2026-12-22 17:58 ET.
