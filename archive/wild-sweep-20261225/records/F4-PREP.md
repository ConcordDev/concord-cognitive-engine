# F4 PREP — Lab notebook (read-only, parallel F3 pass 2)

Prepared 2026-12-25 ET against merged main `5e5a737579` (PR #3437 landed).
No code edited; wild-sweep worktree untouched (F3 builder owns it).
Prompt: feature 4, migration **558**, small. Audit verdict was base-dependent;
substrate is now on main and read in-tree — **ready to build at F3 generational
boundary, stack same branch, recheck 558 free then** (main max migration 554;
sweep stack uses 555 F1, 556 F2, 557 F3, so 558 is next free in-stack).

## Prompt acceptance (verbatim essence)

- Opens **Concord's notebook** in Research: each idea, how tested, result, evidence.
- Filters supported / refuted / couldn't be tested. Refuted shown as proudly as rest.
- **Suggest a question**, or **Check this myself** = same test, same inputs.
- Use `runSolverResearch`, `recordRun`, claims/evidence already written, Research desk.
- Build: notebook screen, list + get actions, question box (saved, length-checked,
  limited per person, may be turned down with a reason).
- Tests: failed-to-run never shown refuted; nothing private becomes public;
  same question twice is one question.
- Claude seams, one named function each: how it picks next idea; stopping repeats.
- Standing: intensity-gated autonomy, every try recorded, money off,
  "passed the checks we ran" never safe/certified, no provider names on screen.

## Substrate contracts (main 5e5a737579, read in-tree)

### Daily cycle — `server/emergent/solver-research-cycle.js`
- `RESEARCHER = "concord-solver-research"`; claims written under this user_id only.
- `runSolverResearch({db, triggered, think, run, remote, saveDtu, evidence})`
  → `runDailyJob({name:"theory", triggered, lastTryAt, work:tryOnce})`.
  Seams injectable for tests. Heartbeat registered `server/server.js:45969`
  `registerHeartbeat("solver-research-cycle", …runSolverResearch({db}))`.
- Flow: reachable engines (`reachableEngines`) → brain proposes hypothesis
  (prompt lists EXPERIMENTS + past 20 tested, "choose something different") →
  `readHypothesis` validates → dedupe key `sha256(canonicalRequest(h))` vs
  earlier claims `detail.key`, already_tested refused → `engineIsWell`
  reference case → `runEngine(engine, op, exp.request(values))` inputs +
  comparedTo → non-PASS records `not_computed` (NOT_COMPUTED) or `failed` →
  `judge` plain arithmetic supported/refuted, never model → evidence body
  sha256 → `EvidenceStore.put` → DTU compose/save → claim record.
- **Statuses written to claims:** `supported`, `refuted`, `not_computed`,
  `failed`, `no_hypothesis`. Every try recorded incl. failures (daily cap
  counts tries). DTU published **only** supported/refuted, scope global,
  visibility public, `machine:{hypothesis, engine, op, runs, measured,
  verdict, evidenceSha256, claimId}`. Refused DTU: claim still records,
  `dtuId:null`, reason `dtu_refused:<why>` — notebook must not link a DTU
  that wasn't saved.
- Claim `detail_json`: `{key, hypothesis, measured, engine:provenance,
  model, dtuId, reason?}`. **Trap: `model` is a provider/model name —
  never surface in notebook API/UI** (standing no-provider-names rule).
  Engine provenance name/version is solver identity, already in DTU; surface
  engine + op, strip model.
- `earlier(db)` reads subject/status/key limit 200; `lastTryAt` from claims.

### Claims store — migration 541 `conkay_research_claims`
`id, user_id, subject, property, value, unit, locator, tier, evidence_sha,
status, detail_json, created_at`, index `(user_id, created_at)`.
`persistResearchClaim` in `server/lib/conkay/nextgen/research-wiring.js:189`.
Notebook source = `WHERE user_id = RESEARCHER` **only** — other users' claims
in same table are private research-sourced values, never notebook material.
That filter is the nothing-private-public boundary; pin it with a planted
private claim fixture.

### Experiments — `server/lib/conkay/research/experiments.js`
`EXPERIMENTS` frozen, 8 today: battery-runtime (pybamm), water-chemistry
(phreeqc), flame-temperature / ignition-delay / hydrogen-flame-speed
(cantera), sunlight-and-climate (climlab), thin-film (tmm), grid-losses
(pandapower). Each `{engine, op, tag, setup, inputs:{min,max,unit,label},
outputs:{path,unit,label}, request(values)}`.
`readHypothesis(p)`, `sentence(h)`, `readOutput(h, outputs)`, `judge(h, value,
baseline)` exported — Check-myself reuses exactly these + `exp.request`.
Only ops computing away from reference case belong; don't add experiments in F4.

### Autonomy — `server/lib/autonomy/daily-job.js` + `runs.js` (migration 553)
- `autonomyLevel()`: `CONCORD_AI_INTENSITY` off/0/false/none → off;
  low/normal → itself perDay (default 1); unset/typo/idle → triggered only.
  **Do not change semantics.** Notebook adds no new autonomous behaviour;
  Suggest-a-question must not trigger a run by itself unless intensity +
  daily cap already allow (safest: question only queues for Claude's picker;
  no run trigger in F4 at all — name it).
- `recordRun(db,{job,actorId,status,reason,outputId,detail})`,
  `lastRunAt`, `recentRuns` (done only). Note solver cycle records tries in
  claims, heartbeat/autonomy layer records runs — builder verifies which
  recordRun calls exist for job "theory" before claiming every-try-recorded
  in notebook copy; notebook reads claims as source of truth either way.

### Research desk — frontend
`concord-frontend/app/lenses/research/page.tsx` → LensShell + ResearchDesk.
`components/research/desk/ResearchDesk.tsx` TABS: library/ask/notes/claims/
maps/review, tab in URL `?tab=`, keyboard keys per tab. Notebook = new tab
`notebook` (key free: check n/b) + `components/research/desk/Notebook.tsx`
dynamic import pattern like Claims/Ask. Desk look: margin skin, `rs-` classes,
desk.css. Distinct room, work biggest, refuted equal prominence.
Existing Claims tab is person's own sourced claims — notebook is Concord's
own tries; label clearly so they never blur. Dedupe: no existing notebook/
solver-research surface found in desk (grep at build start to confirm).

### Domains
`server/domains/research.js`, `research-live.js`, `research-frontier.js`
exist. Prefer actions in research.js if idiom fits (`research.notebook-*`)
else new `server/domains/lab-notebook.js` + domains/index register (shared
file, name in handoff). One action button + Kay; Kay suggest/check ask-first?
Suggest is person's own words — Kay drafting fine, submitting ask-first.
Check-myself runs engine compute — person press; Kay ask-first.

## Build plan

1. **Migration 558** `558_lab_notebook_questions.js`: questions table
   `(id, user_id, question, normalized_hash, status
   pending|accepted|declined, reason, claim_id NULL, created_at, decided_at)`,
   unique `(user_id, normalized_hash)` or global hash? Prompt: same question
   twice is one question — decide: per-person dedupe returns existing;
   cross-person same text = separate rows but picker sees both (privacy:
   never reveal another person's suggestion). Unique per user + hash.
   Shape-repairing ensure + hasTable index-aware (F2/F3 migration class).
   No notebook entries table — claims are entries.
2. **Server lib** `server/lib/conkay/research/notebook.js`:
   `listNotebook(db,{filter,limit,offset})`, `getNotebookEntry(db,id)`,
   status mapping, sanitized detail projection (strip model, raw provenance
   beyond engine/op/version), `suggestQuestion`, `checkMyself(db,id,{run})`.
   Claude seams in cycle or notebook lib, named + commented:
   `pickNextIdea(...)` wrapping current prompt/past-list behaviour,
   `avoidRepeat(...)` wrapping key dedupe + already-tested prompt list —
   behaviour identical, seam only, pins prove.
3. **Actions**: notebook-list, notebook-get, notebook-suggest,
   notebook-check, notebook-questions (own list/status). Owner checks:
   list/get public-to-signed-in? Decide + pin: notebook is Concord's public
   record, signed-in read; guest refused or public — prompt silent, safest
   signed-in like desk, name choice. Suggest/check signed-in owner only.
4. **Screen**: Notebook tab — filter chips supported/refuted/couldn't-test
   with true counts, entry cards idea/setup/inputs/prediction/measured/
   verdict/evidence sha/DTU link when saved, couldn't-test entries show
   reason plain, empty honest ("No tries yet — notebook fills when Concord
   tests an idea; intensity setting governs"), question box length counter,
   own questions with status/reason, Check-myself result inline same inputs
   shown, refuted styling equal pride.
5. **Check-myself contract**: load claim hypothesis from detail, re-run
   `exp.request(inputs)` (+comparedTo) via runEngine fresh, judge, compare
   verdict/measured to recorded, show both + "same inputs, run again just
   now". Engine unavailable → couldn't-test now, recorded verdict unchanged,
   never overwrite claim. Person-triggered compute, rate-limit per person,
   timeout bounded, no DTU/claim write (or own private record named).
   Entries without hypothesis (no_hypothesis/failed early) → check refused
   named "no test was recorded to re-run".

## Honesty traps

- **failed / not_computed / no_hypothesis ≠ refuted.** Filter mapping:
  supported→supported, refuted→refuted, other three→couldn't-be-tested with
  distinct plain labels (solver gave no answer / try failed / no testable
  idea). Counts reconcile total = sum filters.
- Nothing private public: RESEARCHER-only claims filter; planted private
  claim + another person's question absent list/get/API deep-scan; question
  text never shown to others; declined reason shown only to suggester.
- Duplicate question: normalize case/whitespace/punctuation hash, double
  press + concurrent one row, returns existing with status.
- Rate/length: length cap named on screen (e.g. 280), per-person daily cap
  named, refusal reasons plain, cap counts declined too (anti-spam) — decide
  + pin. Empty/whitespace/link-only refused named.
- Evidence: sha + locator shown; evidence body fetch only if store read path
  exists — else sha is receipt, don't fake a viewer. DTU link only dtuId
  non-null. Measured/value/unit from claim/detail, never recomputed display.
- Model/provider name stripped API+UI deep-scan. Engine name is solver
  identity already public in DTU — keep.
- Intensity copy: notebook never promises daily entries when idle/off;
  empty/quiet states name setting truthfully without exposing env var name?
  Plain words: "Concord tests an idea when its autonomy setting allows."
- Suggest ≠ will test: status pending means saved for picker, no promise,
  no fake queue position/ETA. Accepted only when claim_id links real try
  (Claude picker later; F4 may have zero accepted — honest).

## Test pins (fail-before list)

Server: status mapping all five + counts reconcile; failed/not_computed/
no_hypothesis never in refuted filter; private claim planted absent;
model stripped deep-scan; DTU link null when refused; suggest length/rate/
empty/duplicate normalized/concurrent one row/cross-person isolation/
declined reason own-only; check-myself same inputs exact request asserted,
verdict match + changed-engine verdict differs shown both, unavailable
couldn't-test recorded unchanged, no-hypothesis entry refused, cross-account
question isolation, guest refused, migration 558 partial/dup/idempotent,
pickNextIdea/avoidRepeat behaviour-identical seam pins, intensity unchanged
(off/idle no run from suggest).
Frontend: filters/counts, refuted equal rendering, couldn't-test reasons,
empty honest, question box counter/cap/status, check result inline,
error state not false-empty, 390 overflow.
Touched suites: solver-research-cycle, research-ledger, autonomy/daily-job
basis exact; research desk frontend tests.

## Walk outline (exact-final, TEST labelled)

Seed TEST DB claims via real cycle seams (mock think/run): supported,
refuted, not_computed, failed, no_hypothesis + planted private claim.
Desktop 1440: notebook tab counts/filters each, refuted proud, entry detail
evidence/DTU, suggest question + duplicate + too-long + rate, check-myself
supported entry same inputs result, unavailable check honest. Fresh-load 390
every filter + question box overflow 0. Screenshots webp f4/screenshots.
Brains/engines may be offline on VM — mock-seeded TEST entries labelled,
live cycle not claimed.

## Claude seams / risks / questions

- `pickNextIdea`, `avoidRepeat` named functions, behaviour preserved.
- Question→hypothesis conversion + accepted linking = Claude picker;
  F4 questions pending/declined only unless builder wires honest accept.
- Evidence viewer, notebook in Town Square F5 featuring (runs/claims feed).
- Risks: claims detail shape drift older rows (project defensively, missing
  hypothesis = couldn't-test entry still listed); check-myself engine cost/
  timeout; desk tab key collision; research.js domain size idiom.
- Questions for Ramaj/Claude, none blocking build: guest read or signed-in
  only; question caps numbers; check-myself writes own record or ephemeral.

Estimate from audit: F4 ~2 passes. Smallest feature so far — substrate does
the science; F4 is honest presentation + question box.
