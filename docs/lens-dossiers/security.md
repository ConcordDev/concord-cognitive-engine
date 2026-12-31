# Lens dossier — Security

## 1. Purpose
Security is the user's calm operations desk for cyber and physical
security records: asset inventory, vulnerabilities/CVEs, incidents
with playbooks, patrol rounds, camera registration, badge/access
events, SIEM events with correlation and alert rules, and evidence
chain of custody. It records and derives; it does not scan networks,
tap live logs, probe cameras, page anyone, or send notifications.

## 2. Layout map
The Night Watch Desk (approved 2026-12-22): deep
blue-charcoal desk, dark rails, one parchment watch-log page, amber
sole primary. Rooms once: Dashboard · Incidents · Assets · Patrols ·
Surveillance · Access · Threats.

- **Dashboard** — Tonight at a glance (open-incident states and
  open-vulnerability severities each sum to their total, assets
  watched, patrol checkpoints clocked/total, anomalies), Needs a
  person with search and "+N more — search to narrow", the watch log
  (confirmed entries only), incident playbook strip
  Assign → Investigate → Contain → Resolve with Continue playbook,
  Threats & CVEs, Surveillance tiles, Access, Evidence custody, and
  watch-log export/import.
- **Incidents** — open/assign/state/note, playbook attach + step
  confirmation, escalation bench (scores only, nobody notified),
  timeline of confirmed entries. One state per incident.
- **Assets** — register/delete, open-vulnerability links, CVE-to-asset
  text matching (labelled, can over-link, auto-link disclosed),
  access-audit bench with its formula stated.
- **Patrols** — plan rounds/checkpoints, pending rows plain, clock a
  checkpoint once with a note, coverage bench, Calendar shift reminder
  confirmed + deduped.
- **Surveillance** — camera register, tiles only from a labelled
  user-supplied stream source (honest empty placeholder otherwise),
  recorded status (not probed), motion noted by a person, source
  save/clear.
- **Access** — badge events, derived anomalies (repeated denial,
  after-hours granted, rapid zone change), SIEM ingest/correlation
  (IP/user/host pivots in words), alert rules add/update/toggle/
  evaluate/delete. Evaluating can open an incident per qualifying run;
  nothing is emailed or paged.
- **Threats** — vulnerability filing with CVSS-derived severity in
  words, KEV flag only from a checked source, manual affected-asset
  links, status workflow (remediated/accepted leave open counts),
  CIRCL CVE feed and FIRST.org EPSS sourced-or-plain-unavailable, IOC
  sightings from the user's own stream, threat-matrix and
  stated-configuration scan benches.

## 3. Data
Server domain `security` (`server/domains/security.js`), per-user
state: assets, vulns, incidents, cameras, badgeEvents, events, rules,
plus Night Watch patrols, evidence and Calendar receipts. The board
macro (`nightwatch-board`) derives counts, one incident state,
playbook stage, needs-a-person, anomalies and the confirmed-entry log
server-side; anonymous viewers get an empty signed-out board.
Export is `concord-nightwatch` JSON with provenance warning that
camera stream URLs travel with the file; import dedupes by natural
key. External facts: CIRCL CVE-Search feed (ingested as public DTUs,
deduped by CVE id) and FIRST.org EPSS (score/percentile/date) — both
plain-unavailable with sanitised errors when unreachable, never
filled with invented CVEs or scores.

## 4. Core actions
Walked populated end-to-end in one TEST account on the VM dev server
(exact-final rewalk after second polish): empty honest desk → asset →
critical KEV + medium vulns with manual link → CVE text-match +
access audit (score 78 = 100 − 20 − 2) → incident open/attach/state
investigating → Dashboard Continue confirms one step → assign/note/
escalation bench → patrol plan/clock once/coverage/Calendar confirmed
+ deduped → badge denied ×3 anomaly → SIEM ×3 correlate → rule
pattern update + evaluate opens auto incident → camera honest tile/
recorded status/motion/source save+clear → EPSS/IOC + CIRCL
sourced-or-plain → threat/config benches → remediate medium, open
counts drop → evidence sealed → logged → handed over → dashboard
counts/log/needs-search reconcile → export download content-verified
(6,159 bytes in the recorded run) → import deduped → fresh-load
true-390 every room overflow 0 → zero page errors. 23/23.

## 5. Check specs
- `server/tests/security-nightwatch-honesty.test.js` — counts
  reconcile, one state, checkpoint clocks once, custody forward-only,
  remediated not open in access audit, export/import + Calendar
  dedupe with the real dispatch shape, anon empty/isolation.
- `concord-frontend/tests/security-nightwatch.test.tsx` — rooms once,
  reconciled count text, one state word, needs +N, log caption,
  honest camera tile, no concept inventions, Continue playbook
  dispatch, board failure alert + working Retry.
- `concord-frontend/tests/security-lens-states.test.tsx` — page is a
  thin shell around the desk; old SOC/Cases/Advisories/Scanner/Vulns
  tab surface gone.

## 6. Known gaps
- Bench `incidentTrend` / `threatAssessment` / `evidenceChain` and
  the `security-dashboard` risk score are unsurfaced: trend and
  custody derive from the real log/evidence history, and the glance
  shows reconciled counts plus the access-audit formula instead of a
  second score. List macros are covered by the watch board.
- Old SOC/Ops/Advisories/Scanner/Vulns panels unmounted; their records
  are preserved in the same per-user state.
- No live log tap, network scan, camera probe, paging, email or
  notification sending. Camera tiles depend on a stream URL the user
  supplies and controls. Rule evaluation has no dedupe in the macro —
  the UI states that re-evaluating can open another incident.
  CVE-to-asset matching is substring text matching, not verified
  applicability. (Lens 25: rule evaluation dedupes the same
  qualifying event set; a new match set can open a new incident.)
- EPSS/CIRCL success depends on server egress; refusal is plain and
  sanitised. Manifest/Home label and concept binary held for the
  PR/Home pass. Full typecheck not claimed.

## 7. Redesign notes
Identity is distinct from Database Card Index (no oak drawers/cream
catalogue cards) and Government Town Clerk Vault (desk/log, not a
bound register): dark rails, parchment log hero, calm severity in
words. Concept inventions and contradictions were not reproduced —
see the build critique. Second polish darkened the rails/playbook
strip, removed the amber room underline, fixed stage-pill contrast,
correlation pivot wording and count grammar, then rewalked exact
final code.

## 8. Product Standard classification
Standalone shelf product: a person who never heard of Concord can
keep a security watch log, incidents/playbooks, patrols, access and
vulnerability records with reconciled counts and confirmed-entry
provenance. Ecosystem: Calendar patrol reminder confirmed + deduped
and Files watch-log export download-verified/import-deduped are
counted; Atlas sites and Messages on-call are link-only labelled.
Readiness: Not ready until independent audit, a later push choice
after Home/stack clears, merge/deploy, and an independent live
second walk on desktop + fresh-load 390px.

## 9. Inventory and hardening (lens 25 refinement)
49 actions; the Night Watch Desk wires 38. Unsurfaced 11, named in
the footer: incidentTrend, threatAssessment, evidenceChain and the
security-dashboard risk score (trend/custody derive from the real
log and evidence history; the glance shows reconciled counts plus
the access-audit formula instead of a second score), plus
asset-list, vuln-list, event-list, rule-list, incident-list,
badge-audit and camera-list (the watch board carries these
records; no separate surface).
Hardening: placeholder identities (anon/anonymous/guest, any case)
never read or write a per-user bucket — legacy placeholder rows are
unreachable, signed-out lists/board are empty, and stateful actions
whose names are not write-shaped refuse too; strict no-coercion
inputs (non-string/over-long text, enum defaults, string numbers,
invalid dates, unknown affected-asset/event ids, stream URLs with
non-http schemes or embedded credentials all refuse); updates
validate before mutating, so a refused vuln/rule/camera/incident
update changes nothing; incident state moves forward only, closed
incidents are final, re-attaching a playbook cannot reset confirmed
steps; evidence removal only after hand-over and its import history
must prove the custody chain; a round with clocked checkpoints is
log history and cannot be deleted; board/list/export project typed
allowlists (legacy extra fields and malformed rows never travel or
throw); access-audit open basis excludes remediated/accepted from
every term; camera recorded status starts offline (nothing probed
it); rule evaluation dedupes the same qualifying event set;
external feed/enrichment failures are plain and sanitised; import
allowlists every section, reconciles added/skipped/rejected, and
refuses over-cap files whole; inlineError everywhere with
humanised refusals; dirty-form guard. Contract change named:
camera-add recorded status online → offline (depth pin updated).
