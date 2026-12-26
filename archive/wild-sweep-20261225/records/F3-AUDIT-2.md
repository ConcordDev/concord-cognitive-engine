# F3 Audit 2 — One idea, whole business (Pass 2, defects-only + fresh sample)

**Verdict: GENERATIONAL for F3's scope — F4 starts, stop the F3 loop,
no Pass 3.** Same generational scrutiny, independent auditor, builder did
not grade itself (Ramaj 2026-12-25 21:26 ET). Worktree clean at
`3a1feb5050`; probes scratch only
(`f3/audit2-scratch/probe.mjs`, 58 pass / 0 fail after one auditor
fixture-shape correction — Threads `run(b, _i, {call})` arity).
Not merged/deployed/proven live; money off, local held.

## Reruns exact

- Server touched idea-line + handoff-threads + handoff-passports +
  overnight + family-tree **141/141** (workspace `TMPDIR`, /tmp tmpfs
  full on this VM — builder note verified necessary, nothing deleted).
- Frontend IdeaLinePanel **5/5**. ESLint changed server 0 errors
  (1 pre-existing curly warning), frontend 0 errors (2 pre-existing
  set-state-in-effect warnings). Full tsc still owed CI, not claimed.
- Diffs exact: pass 2, 9 files +654/−47; cumulative F3, 10 files
  +1,592/−3 (`next-env.d.ts` reverted out). Patches reverse-apply +
  sha exact (`f3.patch` 103,315 B `857cfff0…45c0fc`,
  `f3-pass2.patch` 62,806 B `e2ccdbe0…518644`). Fail-before logs match
  claims (server 9 pass / 7 fail, frontend 3 pass / 2 fail).
- Walk reconciles: 12/12 desktop + fresh 390, generic-print refusal
  live 400 `use_idea_print`, deleted-design refusal named on screen,
  download `saveAs` canceled by full /tmp named in log (filename
  asserted; download content/sha proven in probe + suite), console
  10×401 + 2×400 named refusals + 1×409. Screenshots viewed — print
  gate with `Download BUILD.md` actual-name button + specific design
  link, deleted refusal banner, phone lines list overflow clean.
  Kay unwalked brains-offline, no real printer — labelled, ask-first
  pinned classification + action level.
- Selling/checkout/coming-soon/safe/certified/guaranteed greps clean
  in cumulative diff (only negative assertions/comments match).

## Audit-1 defects 1–6 closed, re-executed independently

1. **HIGH ask-first bypass closed.** All four idea actions
   (`idea-start/print/press/undo`) + `printers.print` classified
   ask-first and bridge HIGH via `classifyLensActionRisk`; read actions
   (prepare/get/list/print-choices) unclassified. Generic press print
   variants executed — `{}`, `how:"Print"`, `how:"DOWNLOAD"`,
   `how:"print"`, `how:null` all refused `use_idea_print`, zero printer
   calls; generic `how:"download"` with printer fields downloads
   (sha256 exact) and never prints. No internal call path moves a
   printer past the approval card; person panel path unchanged.
2. **Design recheck every press.** Edited-failing at music,
   blocking-questions at launch, edited-unchecked at launch, deleted
   at print + print-choices — all refused named
   (`design_no_longer_passes` / `design_needs_answers` /
   `design_missing`), zero downstream calls, step kept ready, and
   fix-and-retry succeeds at music and launch. Changed-since wording
   truthful, headline carried.
3. **Undo orphan campaign closed.** Piece-fail launch unavailable keeps
   `cmp1`; undo music says kept + link preserved; re-press music +
   retry launch = **one campaign total**. Undo launch deletes;
   relaunch after undo creates a fresh campaign legitimately.
4. **Launch words actual.** Download body names downloaded file,
   printed body says sent to that printer/part, neither claims
   "made by hand". Threads launch-draft body designed/checked only,
   `stop` honours blocking questions, piece-fail deletes created
   campaign, and cleanup-also-fails names the kept campaign id in the
   refusal (executed beyond builder pin).
5. **Idempotency / migration / cross-process.** Same key + different
   idea refused `idempotency_key_reused`; same key other user is their
   own line. Partial table (3 columns + rows) `hasIdeaTables` false →
   ensure repairs, rows preserved. Duplicate idem rows: earliest keeps
   key, later cleared, other user's key untouched, shape truth true
   after. Live claim → `busy_try_again` named; expired claim → press
   works; claim released after press. Cross-process double print /
   double start one each in rerun suite, no raw throws.
6. **Honesty/polish.** `next-env.d.ts` out of cumulative diff; panel
   list failure error + retry, stale labelled, empty only after
   successful read (code + FE pins); download button names actual file
   (`Download BUILD.md` walked); link labels specific per step, print
   link to Make after print/download.

## Fresh sample

Prepare writes nothing (0 rows), 4 steps, no selling words. Failed
design stops, later press refused, zero downstream calls. Unavailable
Studio keeps print done, resume current step music, retry only music.
Cross-account get/press/undo/print-choices/list all not_found/empty.
Download content + sha exact, re-press alreadyDone in suite, launch
`sent:false published:false` record + screen, no send/publish action
reachable. Resume exact step after reload in walk + probe.

## Seams / trivial named, not looped

Print safety + unchecked override + agent plan wording Claude's
(stopping unchecked is the safe direction). Photos named gap, no
substrate in prompt acceptance. Templated launch words draft-labelled.
Music/print Threads passports absent named. Full tsc CI. Claim-expiry:
a press holder crashing mid-press waits out the 300 s claim answering
`busy_try_again`; crash after downstream send but before save can
re-press on retry — inherent without downstream idempotency, named
seam. Deleted-design refusal leaves the stale download button visible
(press refuses again named; banner says start a new line). Panel list
caps at 20 earlier lines without a total count. Print step app link
appears after print/download, not while ready (nothing made yet to
link; design link present). Kay chat unwalked brains-offline.

Acceptance vs prompt met: steps shown before doing, failed design
stops why, print waits person's press on every path incl. agent,
close/reopen resumes right step, undo works, one app unavailable
loses nothing, one page links each app, nothing sent/published, no
selling step anywhere. Generational verdict starts F4.
