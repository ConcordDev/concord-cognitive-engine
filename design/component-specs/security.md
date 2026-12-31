# Security — The Night Watch Desk

- **Archetype:** Watch Log & Custody Record (new — a bound-register
  or catalogue-cabinet layout would distort this work: the unit is a
  confirmed log entry, severity is in words, and evidence custody
  moves forward one step at a time)
- **Component:** `concord-frontend/components/security/NightWatchDesk.tsx`
- **Purpose:** A calm operations desk for security records: assets,
  vulnerabilities, incidents with playbooks, patrol rounds, cameras,
  badge events, event correlation and alert rules, and evidence
  chain of custody. It records and derives; it does not scan
  networks, tap live logs, probe cameras, or notify anyone.
- **Palette (identity colours, tokens `--cn-security-c1…c6`):** `#141A24`, `#F5ECD7`, `#232F42`, `#B08A3C`, `#D9A441`, `#3A465C`
  Deep blue-charcoal desk, parchment log page, brass spine; amber is
  the sole primary action colour; severity and status in words,
  never a coloured dot alone.
- **Rooms (once):** Dashboard · Incidents · Assets · Patrols ·
  Surveillance · Access · Threats.
- **Layout:** Dashboard spread — glance and needs-a-person queue
  left, parchment watch log and playbook strip centre, threats,
  surveillance, access and custody rail right; 390 px single
  column, rooms once, no horizontal scroll.
- **Signature:** an entry is written only when an event is
  confirmed; pending checkpoints stay a plain pending row, never
  inked into the log. One state per incident.
- **States:** blank log page and quiet desk when empty (no invented
  date, names, counts or camera tiles); signed-out visitors see no
  per-user records; refusals inline in plain words and change
  nothing; dirty-form guard; unavailable external sources named
  plainly with nothing invented in their place.
- **Honesty:** counts reconcile on a stated basis (incident phases
  sum to open incidents, severities sum to open vulnerabilities);
  needs-a-person shows rows plus "+N more — search to narrow";
  assets are an inventory you register, not a scan; text matching
  is labelled as able to over-link; camera tiles only from a
  labelled source you supply, recorded status is not a probe;
  custody moves sealed → logged → handed over with a named handler
  and removal only after hand-over; a clocked round is log history;
  closed incidents are final; rule evaluation dedupes the same
  qualifying events; export warns that supplied stream URLs travel
  with the file, import validates and reconciles
  added/skipped/rejected and refuses over-cap files whole.
  Illustrative board material labelled, never reproduced as data.
- **Accessibility:** keyboard path with visible focus, labelled
  rooms and forms, live-region outcomes, AA contrast, colour never
  the only signal (severity, state and custody in words).
- **Board:** `../concept-boards/security.svg` (illustrative).
