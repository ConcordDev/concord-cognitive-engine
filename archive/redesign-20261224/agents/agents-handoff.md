# Handoff — Agents · The Loom (`redesign/agents`)

For Claude to open the PR from this branch. One app per PR.
**Not ready** until Ramaj merges/deploys and an independent live
second walk passes (desktop + fresh-load 390px). Money off.

- Lens: Agents
- GitHub branch: `redesign/agents` (snapshot push of lens files + this handoff; local history does not transfer)
- Lens head (local): `1b73703da1d5abbcdb43ef10cb0e9964de87ea5e`
- Base main: `1cabdedf5aed7d430184972efdde8999b6c49cfc`
- Approved look: `~/workspace/lens-redesign/agents/APPROVED-LOOK.md`
- Concept picture: `concept-loom.webp` in `~/workspace/lens-redesign/agents/` and the approved-looks package (`~/workspace/lens-redesign/approved-looks-package/concord-approved-looks-2026-12-22.zip`, Mac Desktop copy). Binary is NOT in this branch (snapshot transport is text-only) — attach/include the concept picture in the PR.
- Evidence (not in branch): `~/workspace/agents-build/` — screenshots incl. `00-concept-vs-build.png`, `CONCEPT-CRITIQUE.md`, walk script/log, test logs, export.json where applicable.
- Dossier on branch: see `docs/lens-dossiers/` file in the changed-files list below (8 sections, Product Standard classification last).

## Files changed (lens commit, vs base)

- `concord-frontend/app/lenses/agents/page.tsx` (M)
- `concord-frontend/components/agents/Loom.tsx` (A)
- `concord-frontend/tests/agents-loom.test.tsx` (A)
- `docs/lens-dossiers/agents.md` (A)
- `server/domains/agents.js` (M)
- `server/tests/agents-loom-honesty.test.js` (A)
- No deletions in the lens commit.
- Plus this handoff file: `docs/lens-handoffs/agents-handoff.md`
- No shared menu/top bar/Home/manifest changes unless named in the build record below; any shared-hook exception is named there. No new font unless named there (if a font was added, it must be in `concord-frontend/tests/setup.ts`).

## Build record (from overnight queue log — rooms, substrate wired/unsurfaced, honesty rules, proof, held items)

## Agents — The Loom (Tier 1, last) DONE local
- Branch `local/agents-held-20261224`, head `1b73703da`, base/main `1cabdedf5aed7d430184972efdde8999b6c49cfc` (ls-remote verified before commit, unmoved). Local only, no push/PR.
- 6 files: `server/domains/agents.js` (+loom-board/agent-save/agent-delete/run-start/step-decide/run-stop/schedule-fire/team-run/export/import/calendar over existing toolCatalog/runTool/schedules/graphs/templates/threads/budgets), `server/tests/agents-loom-honesty.test.js` (7 pins), `components/agents/Loom.tsx`, agents page thin shell (old Fleet/Roster/Fork/personas/runtime panels unmounted, records preserved), `tests/agents-loom.test.tsx`, dossier created 8 sections. No shared menu/top/Home/manifest/hooks; no new font.
- Approved: The Loom Ramaj 2026-12-22 17:30 ET. Rooms Agents · Runs · Schedules · Teams · Characters once; woven cloth in wooden frame, cobalt sole primary never links, one Approve in view (history duplicate removed; Thread/Start demoted while shuttle waits). Warp threads = allowed tools, unthreaded refused server-side before run starts; steps strictly in order, write/io stops shuttle, reject/stop drops thread reason pinned, later steps pending; bobbin budget estimated tokens (chars/4) user cap halts before spending past it, costPer1k forced 0, no currency, self-hosted/BYOK; one state word per agent (Waiting/Woven before/Not run yet) and schedule (Active/Paused = enabled flag); not-connected tools labelled and drop with reason; guidance postMessage saved/feeds next runs, reply only if model answers; templates woven labels, installs per-user, model names labels only; counts reconcile shown +N more search.
- Substrate honesty fixes in build: legacy fireSchedule/runGraph bypassed warp/approval/budget — never offered, replaced by loom-schedule-fire (paused refused, fireCount/lastFired only on recorded loom run) and loom-team-run (one loom run/member, unmapped member refuses whole run no partial dispatch); import originally ignored schedules/teams and dropped cap — now schedules arrive Paused, team nodes remapped, bobbin cap recorded fresh, second import dedupes agents+schedules+teams; imported-agent budget accumulation fixed in loomAdvance.
- Proof: exact-final populated TEST walk 19/19 after second polish (`loom91809179`: empty cloth honest → thread Sorter TEST dtu_read+dtu_create bobbin 0/5000 → guidance saved no invented reply → read woven shuttle stopped at write one Approve → drop thread reason pinned halted → approved write weaves then read order kept → schedule Paused→Active → fire loom run stops at write fired 1× → Calendar confirmed+deduped → team woven delegates → team run 2 loom runs stop at shuttle → export content-verified warp threads → import deduped → characters not-connected labels → Quality Critic threaded Not run yet); fresh-load true-390 every room overflow 0; server 53/53 across 8 agents suites (7 new pins); frontend 9/9 (3 new + roster/fork-toast/trigger-goal); ESLint touched 0 errors/24 warnings; zero page errors; full typecheck not claimed.
- Critique/polish: wooden frame/shuttle marker/cobalt dashed waiting row, status words woven/waiting for your yes/not woven yet/dropped, bobbin spool caps, hanging-label cards, warp chip check, plural counts, cookie dismiss + empty-state sync in walk. Concept nits not reproduced: beta masthead, Keller/Run #184/times/dollar budget, two Approve primaries, duplicated rooms, Paused beside Active, step6 dropped past waiting step5, cobalt links, All systems woven, invented characters.
- Held/unbuilt: manifest/Home pass, concept binary for PR, autonomous background firing from room (fire here or server schedulers outside lens), capability/benchmark/swarm scores caller-supplied unsurfaced, roster/fork/personas/runtime surfaces records preserved, task definitions on board no dedicated room. Calendar + Files (loom export) counted; DTU creation only via approved dtu_create step; Concord Local grant tools connected/not-connected honest.
- Evidence: `~/workspace/agents-build/screenshots/00-concept-vs-build.png` + 01–09 + concept, `CONCEPT-CRITIQUE.md`, `walk.mjs`, `walk-final.log`.
- Count basis 50 incl. Restaurant: done 17, remaining 33 of 50 (Tier 1: 0, Tier 3: 33), next Mine. Quality checkpoint 4 after Agents + Mine/Sky/Ocean/Council, before Analytics. Not ready: later push choice after Home/stack, Ramaj merge/deploy, independent live second walk desktop + fresh 390.

## Rebase instruction

Snapshot warning: this GitHub branch was pushed as a file snapshot
onto then-current main, carrying lens-head file contents. If main
touched any of the same files after the lens base above, the PR
diff may show reversions of main changes in those files — check
each changed file against current main and preserve main's newer
work where it does not conflict with the redesign intent.
Rebase/cherry-pick onto latest main before opening the PR (base
above may have moved). Preserve both sides on conflicts;
watch shared manifest/Home, `server/domains/index.js` registrations,
and overlapping domain files named in the build record. Re-run the
lens server/frontend tests and a live walk of affected rooms after
rebase. Held for Claude/Home pass: manifest label/tier/icon, fonts,
shared hooks, old-panel deletions named in the build record, and
the known-gaps/unbuilt list there — carry that list into the PR body.

## Draft PR

Title: `Agents: The Loom (held redesign, money off)`

Body outline:
- One app: Agents redesign from the approved concept (picture attached).
- Rooms, sole action, signature moment, and substrate wired: see build record above.
- Honesty/data-integrity rules and money-off state: see build record above.
- Proof: exact-final walk, fresh-load 390, server/frontend test counts, export/transfer verification: see build record above.
- Unbuilt / held / known gaps: copy from build record above — do not drop items.
- Not ready until merge/deploy + independent live second walk (desktop + fresh 390).
