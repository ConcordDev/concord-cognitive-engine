# Platform — The Engine Room (draft, pending Ramaj approval)

Picked: Platform A — Engine Room, Ramaj 2026-12-22 12:50 ET.
Concept: `concept-engineroom.webp` (generated 2026-12-22, no code).

## Identity
Platform surface: Health · Jobs · Storage · Limits · Incidents.
Deep green enamel, cream gauge faces, brass rims, engraved group labels
(Traffic / Execution / Data), signal amber sole primary action, red only
for the open incident / failed count.

## Layout
- Full product area except slim top bar + icon rail; no masthead/wordmark.
- Rooms once in one tab strip; Health active.
- Hero: wall of 6 large analogue gauges aggregated by system group
  (API, Workers, Database, Storage, Jobs, Limits) — never one gauge per
  server; caption "Aggregated from 48 services · not per-server".
- Stale honesty: Jobs gauge hatched/greyed, STALE tag, "last checked
  47 min ago, showing last known value"; footer "Status from real checks
  only — stale readings are labelled."
- Plain summary strip: "Everything is running except background exports,
  which are delayed." No all-normal claim while an incident is open.
- Right rail: Incidents timeline (Open / Watching / Resolved), Limits in
  plain words (Compute / Storage / Bandwidth bars with reset wording),
  Jobs aggregate counts Running / Queued / Failed with search and
  "+1,240 more — search to narrow" instead of a per-job list.
- Plain next-step bar: "Next: check the delayed export queue" + sole
  amber "Open incident".
- Ecosystem strip: Analyse in Analytics · Runbook in Docs · Maintenance
  in Calendar.

## Render nits — do not reproduce
- Gauge dial scales garbled/duplicated (API repeats 95; Storage repeats
  65; Limits shows 70/82 out of order; Jobs repeats 2,000). Real dials
  generated from the metric's real range; needle position must match the
  printed value exactly (Workers needle reads ~24 against "12 running").
- Jobs gauge is STALE while the right-rail Jobs counts look fresh and
  "+1,240 more" does not reconcile with "1,284 done today" — freshness
  and counts from one real state, labelled per panel.
- Top bar "Checked 2 min ago" + "Live aggregation" beside a stale gauge:
  freshness must be per-reading, never a blanket live claim.
- Invented values/regions/times (eu-west p95, 500 GB, 2.0 TB, "resets
  Jan 1 · 18 days left", incident times). Storage/Bandwidth "resets
  Jan 1" is wrong-shaped for capacity limits — reset wording only where
  a real reset exists.
- Duplicate "Open" label on the open incident; Limits gauge duplicates
  the Limits panel — in build, gauge = headline, panel = detail, same
  numbers from same source.
- Database disk vs Storage gauges overlap in meaning; define each
  aggregate once in build so they cannot disagree.

Status: pending Ramaj approve/change.
Engine Room approved Ramaj 2026-12-22 12:51 ET.
