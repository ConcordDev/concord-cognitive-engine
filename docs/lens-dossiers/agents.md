# Lens dossier — Agents

## 1. Purpose
Thread agents with allowed tools, run them step by step on a
woven cloth, approve every write before it happens, cap spend
with a token bobbin, schedule and team them, and keep every
dropped thread's reason pinned. Archetype (Figma50 17/50): NEW
"Warp-Thread Approval Loom & Bobbin Record" — warp threads are
the permission boundary, the shuttle stop is the approval, the
bobbin is the budget record; a generic agent dashboard or task
list would distort that purpose. Standardize the design
language, not the experience; identity distinct from the other
49. The Loom approved look 2026-12-22 17:30 ET.

## 2. Layout map
Woven cloth in a wooden frame (one row per confirmed step,
shuttle stopped mid-row at approval, dropped thread reason
pinned), hanging-label agent cards with warp-thread chips,
bobbin budget spool, schedules/teams/characters woven labels.
Rooms once: Agents · Runs · Schedules · Teams · Characters.
Cobalt sole primary, never for links, one Approve in view.
390: cloth first in Agents/Runs, rooms scroll once. Main's
DepthBadge, identity, realtime indicator/export/panel,
SessionRail, CrossLens recents and New-agent FAB (N, phone
clearance) preserved in the page shell.

## 3. Data
Loom agents (name/character/goal/tools/budgetTokens) in
agentsLens state; runs with ordered steps (tool/kind/status/
tokens estimated/latency/output or error+reason); budgets
(tokenLimit, costPer1k forced 0 in loom, tokensUsed); schedules
(kind/spec/goal/enabled/fireCount); graphs (nodes/edges);
templates with per-user install counts; guidance threads;
calendar receipts. Macro inventory counted at source:
51 total (45 in server/domains/agents.js + 6 in server.js:
start/stop/reset/configure/deliberate/arbitrate). UI wires 18:
loom-board, loom-agent-save, loom-agent-delete, loom-run-start,
loom-step-decide, loom-run-stop, loom-schedule-fire,
loom-team-run, loom-export, loom-import, loom-calendar,
postMessage, createSchedule, toggleSchedule, deleteSchedule,
saveGraph, deleteGraph, importTemplate.

## 4. Core actions
Thread agent (warp = allowed tools) → start run with ordered
steps → read/compute steps weave, write/io steps stop for
approve/reject-with-reason/stop (warp rechecked against the
live agent at approval — unthreaded/deleted/legacy waiting
steps drop, never execute, no fallback agent synthesised) →
bobbin reserves each step's estimated input/context tokens
synchronously before it runs (held across the step, refunded
on failure even if the agent is re-saved mid-step — re-saves
mutate the budget entry in place; cap clear/delete mid-step
never resurrects it; waiting steps hold nothing) and halts before a
step that would pass cap, concurrent runs included → schedules create paused/activate/fire now (loom run
from warp threads, writes stop for approval) → teams save/run
(one loom run per member, unmapped member refuses whole run) →
characters import template into a threaded agent → guidance
saved/feeds next runs (reply only if a model answers) →
export/import loom, Calendar review reminder, delete agent
with cleanup. Calendar + Files (loom export) counted; DTU
creation only via an approved dtu_create step.

## 5. Check specs
- Standing strict/atomic, no coercion on UI writes: object
  text, string/bool/fractional budget, bogus schedule kind,
  unknown/ghost tool, ghost edge, over-cap steps refuse whole
  before mutation. Reserved ids __proto__/constructor/toString
  refused at save/import/graph; board toolCounts is a
  null-prototype map so legacy reserved threads count as data.
- Identical agent/import/schedule/team dedupes (team key
  includes delegation edges; changed edges are a new team);
  identical waiting run double-submit dedupes. Interval spec
  must be ≥1 on create/import/update. Import nested strict:
  2MB, 100/100/100 caps, 500 nodes/edges total, version 1,
  unknown agent references refuse whole, records rebuilt from
  validated fields only, schedules arrive Paused, bobbin cap
  travels fresh (spend/approvals do not).
- Legacy board: junk agents/runs/steps/graphs/budgets
  reconciled on a clone, named in legacyIssues, stored records
  byte-preserved; non-true enabled is Paused, never Active.
- Delete cleanup: bobbin, guidance thread, schedules, team
  seats (empty teams dropped), calendar receipts; recorded
  runs stay, named.
- Calendar heal exactly-one per agent+date+time (title-
  independent, per-slot lock serialises concurrent calls and
  the live agent is rechecked inside the lock before dispatch
  and before the receipt write — a call queued while its
  agent is deleted creates nothing, an in-flight dispatch
  finishing after delete writes no receipt and is not
  confirmed;
  legacy title receipts with a stored marker honoured only
  at that exact slot, 09:00 fallback only with no marker,
  other times get their own reminder): verified-alive
  dedupes, conclusive-gone heals once, unverifiable is not
  confirmed and makes no duplicate; 30-min end rolls past
  midnight to the next date; civil date + real time only.
- Generic export provider masked counts-only, excludeStateLeg
  (no goal/character/importedFrom/thread/receipts). Loom export
  rebuilds validated fields only and skips/counts legacy
  reserved/invalid records (never coerces kind), so its own
  export always reimports. Clearing bobbin cap on edit deletes
  the budget entry; explicit null never resurrects a stale cap.
- inlineError + humaniser (no raw codes/toast), dirty guard
  covers every form field off default including reject reason. Budget estimated tokens
  (chars/4), no currency, self-hosted/BYOK. Counts reconcile
  shown + "+N more — search". Not-connected tools drop with
  that reason, never output.

## 6. Known gaps
- Unsurfaced 33 macros, named: arbitrate, benchmarkAgent,
  clearBudget, clearThread, configure, createTaskDefinition,
  deleteRun, deleteTaskDefinition, deliberate,
  evaluateCapability, executeRun, fireSchedule, getBudget,
  getRunTrace, getThread, listGraphs, listRuns, listSchedules,
  listTaskDefinitions, listTemplates, reset, resetBudget,
  routeTask, runGraph, runtimeOverview, setBudget,
  setScheduleAuto, start, stop, swarmStatus, toolCatalog,
  uninstallTemplate, updateSchedule. Legacy fireSchedule and
  runGraph bypass warp/approval/budget and are never offered;
  loom-schedule-fire and loom-team-run replace them, pinned.
  Capability/benchmark/swarm scores are caller-supplied and
  stay unsurfaced. Task definitions ride the board with no
  dedicated room. Roster/fork/personas/runtime panels
  unmounted, records preserved.
- No autonomous background firing from this room: schedules
  fire here or by server schedulers outside the lens
  (setScheduleAuto unsurfaced).
- Manifest label held for Home pass; concept binary outside
  repo; Figma section 17 gated on Starter MCP limit, script
  saved, not retried.

## 7. Redesign notes
Concept nits not reproduced: "The Loom beta" masthead;
invented A. Keller, Run #184, times, dollar budget/cap; two
cobalt Approve primaries; rooms duplicated rail+tabs; Files
Sorter Paused beside Active; step 6 dropped past waiting
step 5; cobalt links; "All systems woven"; invented
character labels/counts. Concept side-by-side: cloth/frame/
shuttle/bobbin/labels/cobalt match; build cloth is flatter
than concept weave photography, shell masthead shared.

## 8. Product Standard
**Not ready.** Figma50 17/50 local-held; ready requires Figma
section 17, split one-lens PR, maintainer merge/deploy, and an
independent live second walk desktop + fresh-load 390px.
Record only. Classification: core workflows, identity, workspace
management, import/export, search, lifecycle, accessibility,
automation, trust — Required and built; collaboration —
Conditional (teams are agent teams, no multi-user sharing);
AI assistant — Conditional (guidance thread, model reply only
when a model answers).
