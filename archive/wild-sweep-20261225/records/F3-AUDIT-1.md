# F3 Audit 1 — One idea, whole business (first pass)

**Verdict: trust it with a named refinement list — Pass 2, not generational
yet, F4 waits.** One HIGH defect: the generic press action bypasses
ask-first for printing. Everything else material is small and named below.
Worktree clean at `f74e9599b3`; probes scratch only
(`/tmp/f3-audit-probe.mjs`, 24 pass / 14 fail — every fail is a defect
below except G2, an auditor fixture-shape error: `fits` reads
`t.work[kind].record`, fixture omitted `.record`; design-only fits holds
by code + handoff-threads suite).

## Rebase + reruns exact

- Train tip `9fdc80bf73` ancestor of main `5e5a737579` verified; stack
  28 commits `5e5a737579..d19d88c887`, 17 files +8,093/−7; main-move
  270 files vs stack 17 files, **overlap 0**. F1/F2 patch sizes exact
  (203,741 / 283,808 B), `f3.patch` 67,948 B reverse-apply checked.
- Server touched rerun: idea-line + handoff-threads + handoff-passports
  + overnight + family-tree **134/134**. Frontend IdeaLinePanel **3/3**.
  ESLint changed: 0 errors, 8 warnings (set-state-in-effect new panel,
  curly test, rest pre-existing). Full tsc owed CI, not claimed.
- Walk reconciles: 12/12 assertions, errors 10×401 + 1×409 recorded,
  downloaded BUILD.md 1,971 B content real (checks line present),
  screenshots viewed — line rail, passed-checks wording, download
  honesty, launch-draft nothing-sent, links present. Kay unwalked
  brains-offline, no real printer — both labelled in handoff.

## Core verified executed

Prepare writes nothing (lines + builds counts 0), 4 steps, print ask
flag, no selling words. Failed / unchecked / blocking-questions /
generic-error / no-model / thrown-unavailable all stop with why, later
presses refused, zero downstream calls. Passing line: zero calls before
press; download prefers STL, sha256/bytes exact, re-press alreadyDone;
concurrent double print in-process = 1 job; sent wording "has not
printed it yet"; music linked project; launch `generated_draft`,
sent/published false, no send/publish/approve/stage action reachable in
calls; unavailable printers/studio/marketing-create each keep rest +
retry only that step; refusal stays ready not unavailable; cross-account
get/press/undo/print-choices/list all not_found/empty. Threads
launch-draft: offer false (never suggestion), stop on unchecked/fails,
run makes campaign, undo deletes it. Selling/coming-soon/checkout and
safe/certified/guaranteed greps clean in new code ("passed the checks
we ran" throughout).

## Pass-2 defects

1. **HIGH — ask-first bypass via `conkay_design.idea-press`.**
   `idea-print` and `printers.print` are ask-first, but the generic
   `idea-press` action is not in `lib/ask-first.js`
   (`askFirst("conkay_design","idea-press") === null`, executed), and
   `pressIdeaStep` calls `printers.print` through `contextFor().call`,
   which dispatches the lens action directly — the bridge risk check
   that enforces ask-first never sees it. Kay can press print (and
   design-retry/music/launch) with no approval card, violating prompt
   "a print always waits for the person's press" + audit F3 rule
   "ask-first press every time, no auto-print on resume". Panel uses
   `idea-print` for print, so the person path is fine; the agent path
   is the hole. Fix: classify `idea-press` ask-first, or refuse
   step=print on the generic action; pin both. `idea-undo` also
   unclassified — agent can delete launch draft/Studio project unasked
   (handoff.undo is ask-first; parity says classify it too).
2. **Design changed/deleted after passing is never rechecked.**
   Executed: delete the build row after `passes_checked`, then print
   press still calls `printers.print` (1 job), music and launch still
   succeed. Same shape if the design is edited into failing after the
   line passed it — line prints/drafts launch words for a design that
   no longer passes, or no longer exists. Fix: at print/music/launch
   press, reload build, refuse named if missing or verdict no longer
   `passes_checked` (changed-since honesty), pin deleted + edited.
3. **Undo after unavailable launch orphans the kept campaign.**
   Executed: piece-save fails → launch unavailable with
   `detail.campaignId=cmp1` kept (good); undo deletes music and resets
   launch to waiting with detail null; retry creates **cmp2** — cmp1
   orphaned on the board, duplicate campaigns. Fix: undo preserves
   unavailable-step detail/campaign link, or deletes the kept campaign
   and says so; pin one campaign total.
4. **Launch words claim "made by hand" when nothing was made.**
   Executed download-only line: body says "designed and checked in
   ConKay, and made by hand" — file downloaded, nothing printed or
   made. Threads launch-draft body same claim with no print step at
   all. Templated draft is fine; false making claim is not. Fix wording
   to what really happened (designed/checked; printed/downloaded only
   when true). Same defect cluster, Threads step: `stop` ignores
   blocking questions (passes_checked + blocking question → launch
   words, executed null) and piece-save failure orphans the created
   campaign with no undo record (executed: create+piece calls, no
   delete). Fix stop questions + cleanup-or-keep-named on piece fail.
5. **Idempotency + migration robustness (F1/F2 classes).** Same
   idempotency key + different idea silently returns the prior line
   (executed) — fingerprint or refuse named. `ensureIdeaSchema` only
   checks table exists: partial table missing columns → list throws
   `no such column: updated_at` (executed); pre-existing duplicate
   idempotency rows → migration 557 throws UNIQUE at index creation
   (executed). 557 unlanded in-stack, fix free: shape-repair +
   dedupe. Cross-process: `inTurn` is in-memory only, no DB claim —
   two processes can double-press print / double-start same key into a
   raw unique throw; claim or named conversion, pin if feasible.
6. **Small honesty/polish.** `concord-frontend/next-env.d.ts` committed
   in F3 diff pointing at `.next/dev/types` — generated file, unnamed
   in handoff, breaks clean-checkout typecheck until dev runs; revert.
   Panel `refreshList` failure swallowed → false-empty "no earlier
   lines" (F2 class); print step has no app link on the one page
   (design/music/launch do); download button says "making files" even
   when the file is BUILD.md/notes (server message honest, button
   isn't); generic "Open it in its app" labels (builder-named).

## Claude seams judged

Print safety + unchecked-override: seam accepted — stopping unchecked
is the safe direction, override is Claude's call per prompt. Agent plan
wording: seam (but defect 4's false claim is builder-fixable now).
Planner brains-off novel ideas stop designer-unavailable retryable:
honest seam. Photos: prompt intro mentions photos, person steps +
acceptance tests don't; no substrate named — named gap, seam, not
material. Music/print Threads passports absent: named seam, idea line
presses apps directly. Full tsc CI: seam. None of these block Pass 2
scope; defects 1–6 do.

Pass 2 = defects 1–6, pins fail-before/pass-after, walk print-gate +
deleted-design refusal + undo-retry desktop + fresh 390, then
defects-only re-audit. Generational verdict starts F4.
