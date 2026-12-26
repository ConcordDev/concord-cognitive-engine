# Wild Sweep Audit — read-only prep, 2026-12-25

Prompt: `~/workspace/user/files/539D51F2-1720-4F59-AE9E-7E3B85AD4546-MUSE-PROMPT-WILD-SWEEP.md`
Ramaj decisions: audit first; build Concordia-headless style — **all seven on one branch,
continuous, multiple refinement passes per feature until generational**; base branch =
PR #3437 head `claude/merge-train` (head `730ee5e76d` at check), rebase onto main after
#3437 merges. Claude finishes, Grok deploys, money off. Tailscale untouched.

## Basis of evidence (named, not inflated)

- PR #3437 verified live 2026-12-25: open, unmerged, 83 commits / 189 files, base main
  `74414f8728`, migrations 548, 550–554 added (549 not in the PR, not found on main by
  code search — a reserved/elsewhere number; sweep 555–561 does not collide with it).
- Local tree read for main-side code: `~/workspace/concordia-b1/wt`, Concordia stack head
  `7a7e7313e1` on base `854033d3a8` (2026-12-24 main), **sparse checkout** — frontend
  absences there prove nothing. Frontend existence verified by GitHub code search on
  current main instead.
- #3437-only file *contents* could not be read: `get_file_contents` ignores its branch
  argument (confirmed live: `server/lib/autonomy/daily-job.js` on `claude/merge-train`
  returned not-found = it read main). Existence on #3437 is proven by the PR file list;
  behaviour/signatures of those 9 modules are **unverified until the builder's worktree
  is cut from #3437 head — reading them is builder step zero, per feature.**
- No code changed, no worktree/branch created, nothing pushed in this audit.

## Referenced substrate verdicts

Count basis: 34 named paths/modules/actions groups in the prompt.
**23 exist on main with claimed behaviour spot-verified · 9 exist only on #3437
(therefore present in the chosen base, contents unverified) · 2 missing/approx.**

### On main, verified signatures/behaviour

| Ref | Verdict |
|---|---|
| `conkay/build/edit.js` `listParameters(ir)`, `applyEdits` | ✅ as claimed |
| `conkay/build/size.js` `evaluate(ir)`, `sizeBuild(ir,{variables,objective="mass"})` | ✅ |
| `conkay/build/repair.js` `demandsOf`, `weakerThan`, `planChanges` | ✅ all three exported |
| `conkay/optimize/pareto.js` `paretoFront`, `dominates`, `nonDominatedSort` | ✅ |
| `conkay/iterate/receipt.js` `makeReceipt`, `verifyReceipt`, `sha256` | ✅ |
| `conkay/build/uncertainty.js` `propagate`, `solveSettled/Scaled` | ✅ |
| `conkay_design` actions get/edit/list/open/export/optimize/uq/bom.* | ✅ in `server/domains/conkay-design.js` |
| `conkay_design.inhabit.*` manifest/spawn/get/list/edit/stress | ✅ wired to `lib/conkay/inhabit/` |
| `inhabit/` manifest/spawn/roundtrip/solve/stress | ✅ all five; `stress.js` already exports `GAME_LOAD_LABEL = "GAME-LOAD … NOT an engineering verdict"` — feature 6's core rule is already labelled in code |
| `economy/royalty-cascade.js` `registerCitation(db,{childId,parentId,…})` | ✅ exists; do-not-edit stands |
| `dtu_surface.provenance_trail`, `where_used`; `dtus.lineageTree` | ✅ registered actions |
| `lib/handoff/steps.js` STEPS/stepById, `passports.js` KINDS/cardOf, `takers.js` TAKERS | ✅ Threads substrate real; new steps are additive |
| `printers.*` list/jobs/status/parts/print/pause/resume/stop | ✅ |
| `studio.compose` | ✅ registered |
| `marketing.board-*` | ✅ real, via `register()` in `lib/campaign-board.js` (board-list, board-campaign-create, board-piece-save, board-approve…) — note: plain `register`, not `registerLensAction`; builder must match dispatch/owner-check idiom of that file |
| `lib/ask-first.js` | ✅ frozen map; **only `printers.stop` is listed — `printers.print` is NOT ask-first today.** Feature 3 must add it (prompt assumes the mechanism, not the entry) |
| `realm_council.*` open/close session, submit_petition, cast_vote, tally, lobby | ✅ on main; #3437 modifies the domain + adds records/UI |
| `lib/pod-jobs.js` `createPodJobQueue`, `routes/pod-jobs.js` `podJobsEnabled(env)`, token env | ✅ queue other machines pull from, off by default as claimed |
| `lib/conkay/engines/` entries/kernels/manifest/rpc/run-engine | ✅ second-machine engine seam exists |
| `docs/PRODUCT_CONNECTIONS_PLAN.md` | ✅ on main (167 lines) |
| `components/world-lens/BuildingRenderer3D.tsx` | ✅ on main (code search; absent only from sparse local tree) |
| `app/lenses/world-observatory/page.tsx`, `app/lenses/research/page.tsx` | ✅ both lenses exist; town-square home choice is real |
| `components/conkay/workspace/` (DesignPane, Workbench) | ✅ ConKay screens exist here |

### Only on #3437 — present in chosen base, contents unverified

`lib/autonomy/daily-job.js`, `runs.js`, `creative.js`, `lens-uses.js` ·
`emergent/solver-research-cycle.js` · `emergent/art-cycle.js`, `music-cycle.js`,
`use-lens-cycle.js` · `lib/council-records.js`. Plus modified: `realm-council` domain,
council frontend (CouncilRecords/CouncilPanel), `studio` domain, `.env.example`,
`server.js`, heartbeat worker, tests naming the behaviours (`solver-research-cycle`,
`citizens-use-the-apps`, `concord-makes-art/music`, `councils-sit-when-asked`,
`council-decisions-kept`, `ai-intensity-idle`, `autonomy-proof-run`).
`CONCORD_AI_INTENSITY`: **0 hits on main** — semantics arrive with #3437
(`ai-intensity-idle.test.js`); builder reads it in-tree before gating anything.
Features 4 and 5 are wholly dependent on this layer; feature 1's worker and feature 7's
job discipline touch it. This is exactly why stacking on #3437 head is the right base.

### Missing / approximate in prompt

- `docs/FIRST_DRAFT_CHECKLIST.md` — **does not exist** on main or in #3437 file list.
  Prompt says "if it is on main" — it isn't; builder follows PRODUCT_CONNECTIONS_PLAN +
  this audit's generational bar instead. Claude may add the checklist later; not a blocker.
- `components/conkay/designs/` + `workspace/` — actual path is
  `components/conkay/workspace/` (+ `workbench/`); no `designs/` found. Path approx only.
- `components/research/desk/` — not verified; research lens page exists. Builder locates
  the desk components in-tree at feature 4 start.
- `audit/detectors/BASELINE.json` — not in sparse tree, not checked; rule stands regardless:
  never edit it.

## Migrations

Main-side local base tops at 547; #3437 adds 548, 550–554 (549 gap, see above).
Sweep 555–561 sequence cleanly on the chosen base. Idiom (from 547): one file
`NNN_name.js`, `export const description`, `up(db)`/`down(db)` with
`CREATE TABLE IF NOT EXISTS`. Which features truly need their table:
1 yes (runs+versions) · 2 likely yes (share/allow-versions settings; credit itself reuses
citation graph — table only for consent state) · 3 maybe none (Threads history exists;
557 only if idea-line state isn't representable — builder proves need or skips, per prompt)
· 4 yes small (questions) · 5 maybe none (reads runs/council records; petition exists in
realm_council — 559 only if featured/citizen state needs storing) · 6 yes (placed design +
engineering result + load, reload-without-rerun requires persistence) · 7 yes (machines,
hashed keys, pairing codes, job ledger). Recheck number freedom at each feature start —
another PR landing 555+ while sweep builds is the collision risk; one-branch stack means
renumbering is a local edit before archive, cheap if caught per-feature.

## Per-feature readiness on #3437 base

| # | Feature | Readiness | Real work / unknowns |
|---|---|---|---|
| 1 | Overnight inventions | **Ready to build** — all ConKay substrate on main | Worker restart-resume + caps, run/version tables, owner actions, 4 screens. Cost goal only if design has cost estimate. Search deliberately simple + named seam for Claude |
| 2 | Family tree | **Ready** — citation/provenance/planChanges exist | Consent state, copy action idempotent + cycle-proof, private-parent redaction, tree screen. Credit only, never amounts |
| 3 | Idea → business | **Ready-ish** — Threads/print/studio/marketing exist | New steps + idea screen; add `printers.print` to ask-first; failed-design stop; undo/resume semantics of Threads must be read, not assumed |
| 4 | Lab notebook | **Base-dependent** — solver-research only in #3437, contents unverified | Read cycle in-tree first; notebook screen + question box; failed-to-run ≠ refuted; private never public |
| 5 | Town square | **Base-dependent** — autonomy runs/creative/cycles/council-records in #3437 | Weekly page + citizen pages + petition/vote screens; privacy filter is the hard part; pick world-observatory vs society with stated reason, no 84th app |
| 6 | Real physics, web world | **Ready substrate** — inhabit + stress label rule exist | Load definitions → engineering check mapping (Claude judges strength; builder wires honestly-labelled loads), collapse animation from named failed part, result persistence/clear-on-edit, flag-off. Unity archive untouched |
| 7 | Shared computers | **Substrate exists, security is the feature** | Pairing/hash-key/revocation, fixed job list + checked inputs, result shape/size validation, threat doc. Draft-only, stays off, own machines only, no stranger hint anywhere in copy |

Dependency graph: 2 feeds 1's winners (share a winner) and 6 (improve-it versions);
3 uses 1's design/check + printers/studio/marketing; 4 and 5 share autonomy runs
(5 features what 4's notebook records); 7 accelerates 1/6 engines later via `runVersion`
seam — build last, exactly as prompt orders. **Keep prompt order 1→7 on the one branch.**
Shared-file collision map (one branch = sequential, so collisions become review surface,
not merge conflicts): `server/domains/index.js` (new action domains F1/F2/F4/F5),
`server/server.js` (F1 worker start, F7 routes), `lib/ask-first.js` (F1 start-run,
F3 print, F7 pairing), `lib/autonomy/*` read-mostly (F4/F5), frontend lens pages
conkay (F1/F2/F6-entry), research (F4), society/world-observatory (F5), world (F6),
settings/ops surface (F7). Home/menu/manifest: no new app; F5 reuses existing lens —
name any manifest touch in handoff, per cadence rule.

## Base = #3437 head: rebase risks + mitigation

Ramaj chose stack-on-#3437. Risks, named: (a) #3437 changes before merge (Claude fixes
review comments) — sweep base drifts; mitigation: record base head `730ee5e76d` in every
handoff, rebase sweep stack onto new #3437 head at each feature boundary if it moved,
rerun pins. (b) #3437 merges with squash/rebase rewriting SHAs — mitigation: after merge,
rebase sweep onto live main, expect content-identical base; zero-overlap check sweep files
vs main-move files (Concordia archive method), rerun integration + per-feature pins,
renumber migrations if 555+ got taken meanwhile. (c) #3437 stalls — sweep still builds
and archives; landing waits, work isn't lost (local-held stack + patches). (d) Sweep
touching files #3437 also touches (`server.js`, `studio` domain, council frontend) —
mitigation: minimal shared-file edits, each named in feature handoff. None of these block
starting; all are cheaper than building F4/F5 against a main that lacks their substrate.

## Generational bar — definition and stop rule

Per feature, loop: **build pass → live dev-server walk on this VM (1440 + fresh-load
390, every screen/action, populated TEST account, TEST data labelled) → polish vs walk →
independent audit (builder never grades itself) → refinement pass on named defects →
re-audit defects + fresh sample.** Feature is generational when all hold:
prompt-listed acceptance tests pass with exact counts; owner/permission/idempotency/
restart tests executed, not asserted; empty/failed/quiet states honest, zero fake data,
provenance on every number; money off everywhere, no prices/checkout/royalty amounts;
autonomous behaviour intensity-gated + every try recorded in autonomy runs; ask-first
before money/contact/publish/equipment; ecosystem handoffs real populated transfers
where claimed, link-only labelled; look distinct, full-product, work is biggest thing
on page, no dead buttons; unsurfaced/unbuilt named with reason; Claude-seams marked
in code + handoff. **Stop rule (Concordia-proven): material defects get passes; label
minutiae get named in handoff, not looped.** Fresh-sample thinning near zero + audit
verdict top-notch-for-draft = move to next feature. Draft honesty is the product:
Claude finishes, so gaps named precisely beat gaps hidden smoothly.

Effort estimate, honest ranges (builder passes incl. audit loop, not calendar promises):
F1 3–4 · F2 2 · F3 3 · F4 2 · F5 3 · F6 3–4 · F7 3–4 + dedicated security audit pass.
Token/time drivers: live walks + screenshots per pass, independent audits, F6 animation
iteration, F7 threat-model tests. Checkpoint cadence: one commit per unit, patch +
handoff per feature under `~/workspace/wild-sweep/`, QUEUE-LOG line per pass, report to
Ramaj per feature verdict (not per pass), local-held throughout, **one archive branch at
the end for Claude, chunked ~2–3 taps** like Concordia. No tap storm, no PRs.

## Risks / security, per feature

- **F7 shared computers** is the only real attack surface: pairing-code brute force
  (expiry + rate limit + single use), key theft (hash-only storage, instant revoke),
  malicious result payloads (shape/size/schema validation before keep), job-input
  injection (fixed named jobs, checked inputs, never code), cross-user leakage (machine
  sees only own jobs, no names/files), queue poisoning on disappearance (requeue with
  attempt cap). Copy must never hint strangers' machines. Stays off; merge needs
  Claude + Ramaj.
- **F1 worker**: resource caps are safety — one active run/person, 300-version cap,
  step time limit + yield, kill-switch via intensity setting; a runaway search must
  never starve chat/heartbeat (background governor in #3437 is the neighbour to respect).
- **F6 evidence rule**: engineering verdict decides, game-load label never merges;
  collapse animation is illustration of a named failure, copy says "passed/failed the
  checks we ran", never safe/certified. Other-player harm = Claude's call, out of scope.
- **F5 citizens**: always labelled Concord's citizens, never passed as people; private
  players' names/activity never appear — privacy filter tested with a private fixture.
- **F2 private parent**: shows "a private design" only — tree API must redact server-side,
  not hide in UI; turning permission off keeps copies + credit; cycle check server-side.
- **F3 print**: physical equipment — ask-first press every time, no auto-print on resume.
- **F4 lab**: nothing private becomes public; question rate-limit + length check;
  failed-to-run never rendered refuted.
- Prompt vs standing rules: no contradictions found. Money off ✓ free platform ✓
  data integrity ✓ (prompt is stricter than baseline) · PR cadence overridden by Ramaj
  explicitly for one-branch archive flow ✓ · Unity archive untouched, F6 web-only ✓ ·
  no provider names/trademarks in code/copy ✓ · autonomy intensity respected, semantics
  unchanged ✓.

## First-feature kickoff, exact

- Worktree: `~/workspace/wild-sweep/wt` · branch `local/wild-sweep-held-20261225`
  cut from #3437 head `730ee5e76d` (`claude/merge-train`). Local-held, never pushed
  until final archive choice. If fresh-worktree security notice fires, builder stops
  and Ramaj's exact go-ahead wording is:
  **"Go ahead building/testing in wild-sweep worktree despite the failed check"**
- Builder step zero: read #3437-only modules it will touch (`autonomy/daily-job.js`,
  `runs.js`, intensity semantics in `.env.example`/tests) + F1 substrate files whole;
  confirm migration 555 free in-tree; record base head in QUEUE-LOG.
- F1 scope: migration 555 (runs + versions, winners kept, ≤500 non-winners, true totals
  on run) · worker small-step/save/resume, one active run/person, cap 300, `runVersion`
  seam · actions start/list/get/pause/resume/cancel/open-winner, owner-checked server-side,
  same actions button + Kay, ask-first before agent starts a run · deterministic seeded
  search (spread + refine around best), named replaceable function · screens start sheet /
  running strip / morning screen / history in existing ConKay look · tests prompt-listed:
  finishes+saves, restart-resume, cross-account refused, double-start = one run, nonsense
  ranges refused, original untouched, nothing-passes says so, original-already-best says so.
- Walk: dev server, TEST account, small design 20 versions, 1440 + fresh 390, screenshots
  `~/workspace/wild-sweep/f1/screenshots/`, morning screen numbers traced to receipts.
- Then independent audit → refinement passes → verdict → F2. Continuous, no waiting on
  Ramaj except security gate or a decision that is genuinely his.

## Verdict

**Sweep is buildable as ordered on the #3437 base. No prompt claim found false; two
paths approximate, one checklist missing (non-blocking), one ask-first entry to add,
nine modules' contents to verify in-tree at kickoff.** Recommend parent spawns the
continuous builder now with this audit as its brief.
