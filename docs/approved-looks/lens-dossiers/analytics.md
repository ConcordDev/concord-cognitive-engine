# Lens dossier — Analytics

Filed by B9 on the close of the lens's CB-1451 W2 tickets (2026-11-29), in
the CB-1467 template. Sources: the W2 hand-walk of 2026-11-29 against
concord-os.org (Tester account), the builder09 empty-state retest the same
day, and code read from main 9ff75eadd2 (`server/domains/analytics.js`,
`concord-frontend/components/analytics/`, `concord-frontend/app/lenses/analytics/`).

## 1. Purpose

A product-analytics workbench over the user's own tracked events: an
actor-scoped overview, an event tracker with funnels/segments/retention,
saved dashboards with forecasting and anomaly tooling, platform-level live
figures, and an "Ask the analyst" route into Chat. Everything reads the
signed-in actor's own event log and dashboards; the Platform view is the
one platform-wide surface.

## 2. Layout map

Route `/lenses/analytics` (NorthStarFrame; header actions Export · Share
& Publish; "Ask the analyst" pill linking to `/lenses/chat?context=analytics`).
View tabs: Overview · Revenue · DTUs · Actions · Platform · Events ·
Advanced · Funnels.

- **Overview**: actor-scoped stat cards (Total DTUs, Posts, Engagement)
  from `analytics-dashboard`; lists the actor's dashboards and events.
- **Events** (`EventAnalytics`): stat strip (Events / Users / Today /
  Types); "Track an event" form (name, distinct id, property key/value);
  top-events chips from `event-stats` (name · count) that fill the track
  form's name field; funnel builder (comma-separated steps), segment
  explorer (event + property), retention report.
- **Advanced** (`AdvancedAnalytics`): sub-tabs (Reports, Funnels,
  Forecasting, Segments, Anomaly, Data quality on one visit; Reports,
  Paths, Breakdown, Live stream, Alerts, Cohorts, Compare on another —
  the set varies); Saved dashboards list with a "Sort saved dashboards"
  combobox (Recently updated / Name A–Z / Name Z–A / Most widgets) that
  renders when at least one dashboard exists; dashboard create form
  (name, widgets) with a 100-character name limit; forecast form (series
  of date/value points).
- **Platform** ("Platform Live"): platform-wide counters (USERS, DTUS,
  ACTIVE, REVENUE) over 7D / 90D range buttons.
- **Export dialog** (shell): "Export as JSON — Full DTU bundle" /
  "Export as CSV — Tabular data"; on an empty lens it states "Nothing to
  export yet. This lens has no saved items or records, so nothing was
  downloaded."
- **Share & Publish dialog**: 15 tabs, focus-contained, Esc closes.

## 3. Data

Server domain `server/domains/analytics.js`, all actions actor-scoped
unless noted: `event-track`, `event-list` (name filter, newest first,
100-row page), `event-delete` (single row by id), `event-stats`
(per-name counts, count-desc, top 15), `funnel-build` / `funnel-save` /
`funnel-list` / `funnel-delete`, `dashboard-save` / `dashboard-list` /
`dashboard-get` / `dashboard-delete`, `alert-save` / `alert-list` /
`alert-evaluate` / `alert-delete`, `analytics-dashboard` (Overview),
platform aggregates for the Platform view. Records are the actor's own
event rows (name, distinctId, properties, timestamp) and dashboards
(name, widgets, timestamps). Export bundles dashboards + events as DTUs
(JSON) or tabular rows (CSV) via the shared lens exporter.

## 4. Core actions

- Track an event and see it in the stats — WORKING (walk 2026-11-29).
- Save, sort, open and delete a dashboard — WORKING (delete arms an
  inline "Confirm delete?" / "Cancel delete"; the sort combobox orders
  by recency, name, or widget count).
- Delete a tracked event type — FAILING at walk time (no control called
  the server's `event-delete`); fixed in the W2 stack (per-chip delete
  with inline confirm, paging `event-list` until the type is gone);
  pass-after proof is the post-deploy re-walk.
- Forecast with invalid input — WORKING (per-point named errors, e.g.
  "Point 1 has a date that cannot be read.").
- Export — WORKING with data (JSON/CSV contained exactly the walk's
  1 dashboard + 2 events) and WORKING empty (builder09 retest: both
  formats state "Nothing to export yet…", nothing downloads).

## 5. Check specs

In `~/workspace/cb1451/w2-results.jsonl` (B9's CB-1451 record), one spec
per FAILING ticket in WALK_CHECKS.md form: CS-analytics-fix-analytics-004
(delete a tracked event type), CS-analytics-fix-analytics-009 (sort the
events list), CS-analytics-nt-analytics-export_nothing-069 (empty-state
export). The 005 spec is filed with the premise for the desk's
chat-context fix.

## 6. Known gaps

- **FIX-analytics-005 — HELD BY NAME at the desk.** "Ask the analyst"
  routes to Chat with `context=analytics`, but the brain answered with
  platform-scope figures (Total DTUs 575 + 2,035 shadow) against the
  lens's actor-scoped Overview (5–6). It is the third instance of the
  chat ask/context premise family (feed-009, hypothesis-006); the
  scoping fix belongs to the chat-context owner with office visibility
  before stacking. B9's premise is filed in
  `~/workspace/cb1451/PREMISE-W2-ANALYTICS-FIXES.md`.
- **FIX-analytics-010 — 390px half unmeasured** at this seat (no
  viewport control); rides the office mobile route. Desktop: all 8 view
  tabs in one row, nothing clipped, no fixed bottom bar.
- Platform Live: ACTIVE and REVENUE render "—" and the DTU/user figures
  are identical across the 7D and 90D ranges — noted in the walk, not
  ticketed.
- The two test events the W2 walk tracked on the Tester account
  (qa-test-event-004, qa-test-event-009b) cannot be deleted until the
  004 fix deploys — they are the fix's own re-walk fixture.

## 7. Redesign notes

- The Events view's top-events chips read as tags, not data — their
  only pre-fix action (filling the track form) is invisible until
  clicked. A list with counts, sort and row actions (the dashboards
  pattern) would state its affordances plainly.
- The Advanced sub-tab set differed between visits in the same walk;
  whichever mechanism varies it, a user returning to a moved tab loses
  their place. Stability of the tab set matters more than its contents.
- "Ask the analyst" promises lens-scoped answers in its label and
  placement; until the context scoping lands, the label over-promises.
No visual decisions here — look and feel are Ramaj's.
