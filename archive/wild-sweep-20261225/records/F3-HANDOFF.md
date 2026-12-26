# F3 One idea, whole business — first pass handoff

**Not generational. Ready for independent audit.** Local held, money off,
no push/PR/merge/deploy/Tailscale. No selling step, nothing sent or
published anywhere in the line.

## Rebase boundary (step zero)

- PR #3437 **merged**: live `origin/main` = `5e5a737579` ("Merge #3437:
  autonomy, chat depth, privacy, safety and the new tagline"), train tip
  `9fdc80bf73` is an ancestor of main.
- Sweep stack (28 commits on old train head `730ee5e76d`) rebased onto
  `5e5a737579`: zero file overlap with the 270 main-move files, stack diff
  byte-identical before/after, new stack head `d19d88c887`.
- Pins rerun on rebased stack: server overnight 37 + family 41 = **78/78**,
  frontend Overnight+FamilyTree **26/26**.
- `f1.patch` / `f2.patch` regenerated from rebased ranges
  (203,741 B / 283,808 B). Engine-chain PR #3457 untouched.

## Head / files

- F3 base `d19d88c887` → head `f74e9599b3`, 3 commits
  (`0d0e0e6ae0` backend, `1bdffb9ab2` screens, `f74e9599b3` walk polish).
- 11 files, +987/−5: migration `557_conkay_idea_line.js` (557 verified
  free after 556), `server/lib/handoff/idea-line.js`,
  `server/lib/handoff/steps.js` (Threads `launch-draft` step),
  `server/lib/ask-first.js`, `server/domains/conkay-design.js`,
  `server/tests/conkay-idea-line.test.js`, `IdeaLinePanel.tsx` + test,
  `Workshop.tsx`, `places.ts` (Make → One idea, `?view=idea`).
- `f3.patch` 67,948 B reverse-apply checked.

## What was built

Threads is the joining engine, extended not forked: each step runs the
receiving app's own action through `contextFor().call`, presses serialise
per person with `inTurn`, and line state lives in `conkay_idea_lines`
(migration 557 — Threads history alone cannot hold idea/step state, so
the table is needed; records stay in their own apps, the line links them).

1. **Prepare** shows the four steps and what each does before anything
   happens; writes nothing.
2. **Start** (ask-first for Kay) designs via `buildFromBrief` + `saveBuild`.
   `passes_checked` proceeds with "Passed the checks we ran" + headline.
   `fails`/`mismatch` stops the line with why, plain + headline, later
   steps never run. `unchecked` stops too — it has not passed the checks
   we ran and the line will not print it as if it had. Blocking questions
   stop with the question. Designer unavailable keeps the idea, retryable.
3. **Print or download** waits for the person's press. Printers/parts read
   live (`printers.list/parts`); print press is its own action
   `conkay_design.idea-print`, and **`printers.print` is now ask-first**
   (was only `printers.stop`). Sent job says it has not printed yet — the
   person's computer asks there too. Download returns the real making
   file (base64 + sha256 + bytes, STL/DXF/STEP preferred); nothing printed.
4. **Music** via `studio.compose`, saved project, titled from the design
   name, linked to Studio.
5. **Launch draft** via `marketing.board-campaign-create` (source =
   conkay design, so the Threads thread joins) + `board-piece-save`
   `origin: generated_draft`, stage draft, `sent:false published:false`
   in the record and on screen. Campaign is kept if the piece fails, so
   retry only adds words.
6. **Resume** — line list + get carry on at the exact step after reload.
   **Undo** — launch draft deleted, Studio project deleted, download steps
   back (file stays on their computer, said so), sent print and design
   refuse with honest reasons. **Unavailable app** marks only that step,
   keeps the rest, retry presses only it. Double start (idempotency key)
   and double press make one. Cross-account reads/presses as not found.
7. **Threads step** `launch-draft` from `conkay.design` → marketing
   campaign, own-way in Send-to, never the suggestion, only on the design
   itself, refuses unchecked designs, undo deletes the draft.

## Tests (exact)

- New server `conkay-idea-line` **9/9** (migration, prepare writes
  nothing, ask-first both names, failed stops + later never run, passing
  full line with real deterministic design + download bytes, print press
  + cannot-undo, unavailable keeps rest + retry, designer unavailable
  retry, Threads step refusal). Fail-before: import error without the
  feature (`f3-fail-before.log`).
- Touched: handoff-threads + handoff-passports + idea-line + overnight +
  family-tree **134/134**. `printers.test.js` fails to import
  `tools/concord-local/lib/client.mjs` — sparse-checkout absence,
  reproduced with F3 stashed, pre-existing.
- Frontend IdeaLinePanel **3/3**. ESLint changed files: 0 errors
  (warnings: set-state-in-effect in new panel, curly in test, rest
  pre-existing). Scoped tsc on panel/places: only pre-existing
  `lib/api/base.ts` process types in scoped config; full-app tsc owed CI.

## Walk (exact-final, isolated TEST DB `/tmp/f3-devdata`, TEST account)

Desktop 1440 + fresh-load 390: **12/12 assertions** (`f3/walk.mjs`,
`f3/walk-log.json`, screenshots PNG+WebP `f3/screenshots/` 8).
Idea → plan shown nothing done → design passed → reload resume at print →
download real file (BUILD.md 1,971 B for the cut-length beam; content
verified) → music real Studio project → launch draft nothing sent →
undo draft → failed design stops no print press → fresh 390 overflow
390/390 plan included. Console errors: 11× 401 auth-refresh, recorded.
First walk run hit a selector ambiguity in the walk script (9 assertions
passed before it); fixed and rerun twice, second rerun exact-final after
walk polish (music title from design name, download prefers making
files). Kay chat unwalked (brains offline); ask-first pinned at action
level. No real printer in walk — print press pinned server-side with
injected call; download walked real.

## Gaps / Claude seams

- **Print safety + agent plan wording** (prompt-assigned to Claude):
  unchecked-design stop has no person override; whether it may proceed
  on say-so is Claude's call, marked in `idea-line.js`.
- Novel ideas (phone stand) need the planner brain; brains-off they stop
  as designer-unavailable with the idea kept — honest, retryable.
- Photos step: prompt's person-flow mentions photos; no photo action was
  wired (no existing step substrate named in prompt) — named gap.
- Music/launch words are templated from idea/design name, labelled draft;
  richer drafting is Claude's. No rename/edit of launch words in-line
  (Marketing board link is the edit surface).
- Threads steps for music/print from a design thread were not registered:
  no passport kinds for studio project / print job exist, so `takeOne`
  proof cannot hold; idea line presses those apps directly. Named.
- Full-app tsc owed CI. Generic "Open it in its app" link labels.

## Pass 2 (F3-AUDIT-1 defects 1–6) — ready for defects-only re-audit

**Not generational. F4 waits on the independent auditor's verdict**
(Ramaj 2026-12-25 21:26 ET: same generational scrutiny, independent
auditors, every feature). Local held, money off, no
push/PR/merge/deploy/Tailscale/deletion. Worktree clean, servers
stopped, ports 3000/5050 free.

- Head `3a1feb5050` (backend `e18a3d20cc`, screens `3a1feb5050`) on
  `local/wild-sweep-held-20261225`, base main `5e5a737579`, F3 base
  `d19d88c887`, first-pass head `f74e9599b3`.
- Pass-2 diff 9 files +654/−47; cumulative F3 10 files +1,592/−3
  (`next-env.d.ts` reverted to main, out of the cumulative diff; the
  revert landed in the backend commit because it was already staged).
- Fail-before: 7 new server pins 9 pass / 7 fail on first-pass code
  (`f3/pass2-fail-before.log`), 2 new frontend pins 3 pass / 2 fail
  (`f3/pass2-fe-fail-before.log`).
- Patches reverse-apply checked: `f3.patch` 103,315 B sha256
  `857cfff0…45c0fc`, `f3-pass2.patch` 62,806 B sha256 `e2ccdbe0…518644`.

Defects closed:

1. **HIGH ask-first bypass.** `conkay_design.idea-press` and
   `idea-undo` classified ask-first (bridge HIGH, pinned via
   `classifyLensActionRisk`); generic press also refuses print
   outright (`use_idea_print`) whoever calls it, so no internal
   `contextFor().call` path moves a printer past the approval card.
   Person panel unchanged: print via `idea-print`, download/music/
   launch/design-retry via generic. Walked live: direct generic
   print call refused 400 `use_idea_print`.
2. **Design recheck every press.** Print/download/music/launch and
   print-choices reload the build: deleted → `design_missing`,
   blocking questions → `design_needs_answers`, verdict no longer
   `passes_checked` → `design_no_longer_passes`, each named with
   changed-since wording + headline, step kept ready so fixing the
   design and pressing again works (pinned). Edited-failing and
   edited-unchecked fixtures pinned; deleted walked live.
3. **Undo orphan campaign.** Kept campaign link preserved through
   undo (said on screen) and through the music re-press; retry adds
   words to the same campaign, one campaign total pinned.
4. **Launch words actual.** Download-only body names the downloaded
   file, printed body says sent to that printer/part, neither claims
   "made by hand"; Threads launch-draft body designed/checked only,
   `stop` honours blocking questions, piece-save failure deletes the
   just-created campaign (cleanup failure names the kept campaign).
5. **Idempotency + migration + cross-process.** Same key + different
   idea → `idempotency_key_reused`, nothing started. Migration 557
   (unlanded in-stack) repairs partial shapes and duplicate
   idempotency rows (earliest keeps key, later rows preserved key
   cleared); `hasIdeaTables`/`ensureIdeaSchema` column+index aware.
   DB claim (`claim_owner`/`claim_until`, 300 s) on press/undo/start
   + immediate-transaction start insert: cross-process double print
   = 1 job, double start = 1 line, mismatch refused, no raw throws
   (pinned with child processes). A press whose holder crashed waits
   out the claim and answers `busy_try_again` meanwhile — named seam.
6. **Honesty/polish.** `next-env.d.ts` reverted; panel list failure
   is error + retry (stale list labelled, empty only after a
   successful read); print/download step links to Make with the
   build; download button names the actual file (`Download BUILD.md`
   walked, `beam.stl` pinned) from `printChoices.downloadFile`;
   link labels specific per step.

Tests exact at head: server idea-line **16/16** (9 + 7 pass-2),
touched idea+handoff-threads+handoff-passports+overnight+family
**141/141** (audit basis 134 + 7 new), frontend IdeaLinePanel
**5/5**. ESLint changed: server 0 errors 1 pre-existing curly
warning, frontend 0 errors 2 pre-existing set-state-in-effect
warnings. Scoped tsc panel clean (`f3/tsconfig.scoped.json`);
full-app tsc still owed CI/memory. Note: `/tmp` tmpfs is 100% full
on this VM — cross-process pin needs a workspace `TMPDIR` here
(16/16 with `TMPDIR=~/workspace/wild-sweep/f3`); standard tmpdir in
CI. Nothing deleted to make space.

Walk exact-final, isolated TEST DB `f3/devdata-pass2`, TEST account
`f3p2walkb`, desktop 1440 + fresh-load 390: **12/12 assertions**
(`f3/walk-pass2.mjs`, `f3/walk-pass2-log.json`, screenshots PNG+WebP
`f3/screenshots-pass2/` 6). Honest empty list, BUILD.md button +
specific design link, generic-print refusal live, download real
(filename asserted; `saveAs` canceled by full /tmp, named in log),
music/launch specific links, undo + retry launch, deleted-design
refusal named on screen, fresh 390 overflow 390/390 earlier lines
listed. Console errors 13: 10×401 auth-refresh, 2×400 (the two
named refusals), 1×409 phone re-register. Earlier attempts named:
first walk DB under /tmp failed registration 500 (tmpfs full),
relocated to workspace; first download `saveAs` canceled same cause.
Kay chat unwalked (brains offline) — ask-first pinned at
classification + action level. No real printer — print press pinned
server-side, gate walked live.

Seams unchanged: print safety/unchecked override + agent plan
wording Claude's, photos named gap, templated launch words,
music/print Threads passports absent, full tsc CI, claim-expiry
wait above, panel-only discovery. Ready for defects-only
independent re-audit; generational verdict starts F4.
