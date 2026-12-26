# Wild Sweep archive — 2026-12-25/26

Seven features built Concordia-headless style on one local branch
(`local/wild-sweep-held-20261225`), Ramaj's override of the prompt's
one-branch-per-feature PR cadence. Claude finishes/splits/lands in
cadence, Grok deploys, Ramaj merges. **Money off everywhere. Nothing
here is merged, deployed, or proven live.** Generational = independent
auditor verdict for headless scope, builder never graded itself.

## Stack / base / rebase history
- Original base: PR #3437 head `730ee5e76d` (Ramaj's choice).
- Rebased onto main `5e5a737579` after #3437 merged (F3 boundary),
  onto `efb1a5509d` during F6 (main took migration 562), and onto
  **`312a5127274240763046f200ec09fc13622f5e1d`** before F7 (zero file
  overlap each time, pins rerun).
- Stack head: **`c277a7f8fc1158201e4e28fe6d90e8fefb1b27d4`**, 86 commits,
  cumulative 67 files +21,567/−123 vs base main.
- At landing: recheck live main, rebase/cherry-pick feature by feature
  in stack order, preserve main's newer work, never snapshot-revert,
  rerun each feature's pins + walk after any rebase. Migrations
  **555–561** are the sweep's; main already carries **562** — no
  collision at package time, recheck freedom at landing; renumber
  only if taken, in stack order.

## Landing order (stack order, one feature per PR, 3–4 open max)
1. **F1 Overnight inventions** (migration 555) — GENERATIONAL (F1-AUDIT-3, 3 passes). Patch `patches/f1.patch` (203,741 B, 12 files, 12 files changed, 3083 insertions(+), 7 deletions(-)), base `312a512727` → head `9f03d86103`. Tests at verdict: server overnight 37/37, touched 148/148, frontend 19/19. Records `records/F1-HANDOFF.md` + audits.
2. **F2 Family tree of inventions** (migration 556) — GENERATIONAL (F2-AUDIT-6, 6 passes). Patch `patches/f2.patch` (283,808 B, 9 files, 9 files changed, 5011 insertions(+), 1 deletion(-)), base `9f03d86103` → head `40505402b0`. Tests at verdict: family 41/41 + overnight 37/37 = 78/78, frontend 26/26. Records `records/F2-HANDOFF.md` + audits.
3. **F3 One idea, whole business** (migration 557) — GENERATIONAL (F3-AUDIT-2, 2 passes). Patch `patches/f3.patch` (103,329 B, 10 files, 10 files changed, 1592 insertions(+), 3 deletions(-)), base `40505402b0` → head `cdf8033e29`. Tests at verdict: idea 16/16, touched 141/141, frontend 5/5. Records `records/F3-HANDOFF.md` + audits.
4. **F4 Lab notebook** (migration 558) — CAPPED by Ramaj 2026-12-26 00:24 ET after Pass 13 committed un-audited; NO generational verdict; residual = Claude final-security seam. Patch `patches/f4.patch` (142,094 B, 10 files, 10 files changed, 2459 insertions(+), 5 deletions(-)), base `cdf8033e29` → head `7180cdc146`. Tests at verdict: notebook 30/30, touched 74/74, frontend 7/7 (Pass 13 un-audited; core verified audits 1-12: nothing HIGH, no private leak, failed never refuted). Records `records/F4-HANDOFF.md` + audits.
5. **F5 Town square** (migration 559) — GENERATIONAL (F5-AUDIT-4, 4 passes). Patch `patches/f5.patch` (173,323 B, 13 files, 13 files changed, 2774 insertions(+), 56 deletions(-)), base `7180cdc146` → head `de11fc95b3`. Tests at verdict: town 26/26, touched 101/101, frontend panel 10/10 touched 17/17. Records `records/F5-HANDOFF.md` + audits.
6. **F6 Real physics in Concordia web world** (migration 560) — GENERATIONAL (F6-AUDIT-12, 12 passes); setting default OFF, Unity untouched. Patch `patches/f6.patch` (242,521 B, 14 files, 14 files changed, 4011 insertions(+), 52 deletions(-)), base `de11fc95b3` → head `bb943f2f26`. Tests at verdict: touched 62/62, frontend 38/38. Records `records/F6-HANDOFF.md` + audits.
7. **F7 Shared computers (DRAFT ONLY, stays OFF)** (migration 561) — GENERATIONAL for draft scope (F7-AUDIT-5, 5 passes); merge only if Claude AND Ramaj both say so. Patch `patches/f7.patch` (142,149 B, 15 files, 15 files changed, 2638 insertions(+)), base `bb943f2f26` → head `c277a7f8fc`. Tests at verdict: shared 33/33, touched 59/59+21/21, frontend panel 7/7 siblings 29/29. Records `records/F7-HANDOFF.md` + audits.

Never apply a later feature before the earlier ones it stacks on
(shared files: domains/index.js, ask-first.js, BuildReportCard.tsx,
client-config, server.js). `split-archive.sh --dry-run` lists the
split; without `--dry-run` it applies patches in order onto a clean
tree at base main (run it in a fresh worktree, one commit per feature
is Claude's call).

## Boundaries / seams Claude must carry into PRs
- **F4 capped, not generational:** Ramaj capped the link/path
  suggest-filter loop 2026-12-26 00:24 ET. Pass 13 committed
  un-audited (desktop walk 18/18, fresh-390 incomplete). Core verified
  through 12 audits (nothing HIGH, no private-claim leak, failed never
  refuted). Accepted residual for Claude final security: link-filter
  shapes beyond Audit-12 class, literal unicode-space breaks, backtick
  env, two-label decimal ruling, quadruple encoding, `%u2215`,
  separator word/word, letter folds, ZWJ. Also Claude seams
  pickNextIdea/avoidRepeat (named, identical behaviour).
- **F7 draft-only, stays OFF:** `CONCORD_SHARED_COMPUTERS` exact `1`
  only, default off (routes 404, honest-off panel). Own machines only,
  no stranger hint anywhere. **Merge only if Claude AND Ramaj both say
  so**, after Claude's full security review. `docs/SHARED_COMPUTERS.md`
  rides inside the F7 patch. Result-trust/recheck policy, job breadth,
  machine packaging, transport/TLS, rate/range/lease numbers = Claude.
- **F6 setting default OFF** (`CONCORD_WORLD_REAL_PHYSICS` exact `1`),
  web only, Unity untouched (diff 0). Game physics is never evidence;
  engineering verdict decides, animation shows it. Strength/combination/
  dynamics/foundations, other-players-hurt, collapse art/GLB naming
  (envelope stated on screen), unchecked-placement policy (refuse
  implemented), spot-picking = Claude.
- **Full-app frontend typecheck owed CI** for every feature (VM memory;
  scoped tsc + lint clean per feature, named pre-existing errors only).
- **Kay chat unwalked** (brains offline) across features; ask-first /
  action-level pins only. Live Kay walk owed when brains are up.
- Money off, buying/selling/payouts off, price-0 free listings valid.
  No safe/certified/guaranteed claims — "passed the checks we ran".
- Per-feature Claude seams are named in each `records/FN-HANDOFF.md`
  (search/recheck/second-machine F1; royalties/licences/invites F2;
  print safety/agent wording F3; featuring/new acts/lens-uses F5).

## PR statement (per feature, adapt)
"Wild Sweep FN <title>, migration <n>, from archive
wild-sweep-20261225 (stack base main 312a512727, feature head
<above>). State: <generational verdict / F4 capped / F7 draft-off
gate>. Tests: <above>; full-app tsc owed CI. Walk: desktop 1440 +
fresh-load 390 on isolated TEST DB (detail in handoff). Money off.
Unfinished/seams: <handoff list>. Not proven live until merge +
deploy + independent live second walk."

## Contents
- `patches/f1..f7.patch` cumulative feature patches (landing units)
  + `patches/fN-passM.patch` regenerated pass patches (review only).
- `records/` prompt, AUDIT.md, QUEUE-LOG.md, per-feature
  HANDOFF/LOG/AUDIT-*/PREP (F4–F7 prep; F1–F3 had none).
- `TABLE.json` / `TABLE.md` ranges, sha256, bytes, files.
- `split-archive.sh`, `CLAUDE-HANDOFF-DRAFT.md`, `CHUNK-PLAN.md`.
- Screenshots/walk scripts stay in `~/workspace/wild-sweep/fN/`
  (not in archive; binary weight) — paths named in handoffs.
