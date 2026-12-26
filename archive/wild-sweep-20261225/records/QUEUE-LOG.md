# Wild sweep queue log

One branch continuous, Concordia-style (Ramaj, 2026-12-25): all seven
features on `local/wild-sweep-held-20261225` in `~/workspace/wild-sweep/wt`,
multiple refinement passes per feature until generational, Claude
finishes, money off, local held until the archive branch at the end.
Base: `claude/merge-train` (PR #3437) head `730ee5e76d` chosen by Ramaj;
rebase to main after #3437 merges. Migrations 555–561 reserved F1–F7,
recheck freedom at each feature boundary.

| Feature | Migration | State | Head | Records |
|---|---|---|---|---|
| F1 Overnight inventions | 555 | generational (F1-AUDIT-3) | `2d97d0d52e` | `F1-HANDOFF.md`, `F1-LOG.md`, `F1-AUDIT-1/2/3.md`, `f1.patch`, `f1-pass2.patch`, `f1-pass3.patch`, `f1/screenshots/` |
| F2 Family tree of inventions | 556 | generational (F2-AUDIT-6) | `2080f91797` | `F2-HANDOFF.md`, `F2-LOG.md`, `F2-AUDIT-1/2.md`, `f2.patch`, `f2-pass2.patch`, `f2-pass3.patch`, `f2-pass4.patch`, `f2/screenshots/`, `f2/screenshots-pass2/`, `f2/screenshots-pass3/`, `f2/screenshots-pass4/`, `f2/walk*.mjs` + logs |
| F3 One idea, whole business | 557 | pass 2 built + walked, ready for defects-only re-audit (not generational) | `3a1feb5050` | `F3-HANDOFF.md`, `F3-LOG.md`, `F3-AUDIT-1.md`, `f3.patch`, `f3-pass2.patch`, `f3/screenshots/`, `f3/screenshots-pass2/` |
| F4 Lab notebook | 558 | not started | — | — |
| F5 Town square | 559 | not started | — | — |
| F6 Real physics in Concordia | 560 | not started | — | — |
| F7 Shared computers (draft-only, stays off) | 561 | not started | — | — |

## Entries

- 2026-12-25 F1 first pass: base `730ee5e76d` → head `da7ff17bec`
  (5 commits, 11 files). Server tests 18/18, touched suites 114/114,
  frontend 5/5 (12/12 with BuildStage). Live walk desktop 1440 +
  fresh-load 390 on isolated TEST DB/account, cap-20 I-beam run
  20/20 passed, winner 79.1→34.2 kg; pause/resume/cancel/history/
  open-winner walked; 4 walk-caught defects fixed and re-walked.
  Not claimed generational/done; independent audit next, then
  refinement passes. Detail in `F1-HANDOFF.md` + `F1-LOG.md`.

- 2026-12-25 F1 pass 2: audit must-fix + polish closed, head
  `b0ff0418fd` (5 commits from `da7ff17bec`). Server overnight 31/31,
  touched suites 128/128, frontend 16/16, eslint + scoped tsc clean
  (full tsc owed CI). Live walk 23/23 assertions desktop 1440 +
  fresh 390, cheaper/stronger UI, nothing/original-best rendered,
  active-state banners; Kay chat not walked (brains offline,
  action-level labelled). Ready for independent re-audit; F2 waits.

- 2026-12-25 F1 pass 3: F1-AUDIT-2 list closed, head
  `2d97d0d52e` (4 commits from `b0ff0418fd`). Opened-state from
  version rows, claim-renew checked (no takeover duplicate),
  plain original failing, nothing/original-best/failing headings
  distinct, legacy terminal reasons recomputed (999→286+147
  named unknown=433, idempotent), ensure race/index logging,
  seed/reasons-expand/unit-word/dim-guard/uncertainty-notes
  polish. Server overnight 37/37, touched 148/148, frontend
  19/19, eslint + scoped tsc clean (full tsc owed CI). Live walk
  18/18 exact-final: concurrent opens view exact, nothing/
  original-best/failing mornings, fresh 390 seed placeholder
  visible overflow 0. Ready for re-audit defects only; F2 waits
  on verdict.

- 2026-12-25 F2 first pass: base `2d97d0d52e` (F1 generational) →
  head `70bc7c20fa` (3 commits, 9 files). Migration 556 sharing +
  lineage claim tables; owner share/allow, claim-copy one-per-press,
  credit chain via untouched `registerCitation` (credit only, no
  amounts), private node exactly "a private design" deep-scan pinned,
  F1 winner structured lineage + derive-on-read backfill. Server
  family-tree 15/15, overnight 37/37, frontend 18/18, lint + scoped
  tsc clean (full tsc owed CI). Live walk exact-final isolated TEST
  DB, three accounts: desktop 1440 28/28 + fresh 390 continuation 6/6
  overflow 390/390; run 1–2 page-load stops and run 3 wrong phone
  handle named in handoff, scripts fixed; walk-caught ancestor-edge
  duplication fixed/pinned/re-walked. Feature patch `f2.patch`
  88,928 B reverse-apply checked; cumulative stack
  `730ee5e76d..70bc7c20fa` = 17 files, +4,672/−7. Ready for
  independent audit; F3 waits on verdict. Money off, local held.

- 2026-12-25 F2 pass 2: F2-AUDIT-1 must-fix list closed, head
  `a90f495e43` (4 commits from `70bc7c20fa`, 6 files +1,842/−387;
  cumulative F2 9 files +3,045/−1, stack 17 files +6,127/−7).
  Fail-before 12/12 new server pins on first-pass code. Copy
  allowlist (7 secrets absent child+grandchild), truthful credit
  consent + partial who/why before navigation + deep-55 all credited,
  immediate claim (cross-process exact), true truncation split by
  cap, changes honesty + 20-of-30 expand, private-subtree collapse +
  deleted distinct, deleted-copy fresh path, panel error/pagination/
  parity/heading/revoke-open, robustness set. Walk-found: sanitized
  report must carry parts/parameters/gaps or the copy won't open —
  fixed/pinned. Server family-tree 27/27, overnight 37/37, frontend
  25/25, eslint + scoped tsc clean (full tsc owed CI). Walk
  exact-final isolated TEST DB three accounts: desktop 1440 29/29 +
  fresh-390 continuation 3/3 overflow 390/390 (phone leg timed out
  in desktop run under load, labelled continuation). Patches
  `f2.patch` 166,629 B + `f2-pass2.patch` 146,596 B reverse-checked.
  No rebase mid-pass (Ramaj 16:33 ET: #3437 merge expected ~18:00 ET,
  rebase at feature boundary + rerun pins). Ready for independent
  re-audit; F3 waits on verdict. Money off, local held.
- 2026-12-25 F2 pass 3: F2-AUDIT-2 defects 1–4 closed, head
  `a67c57eadf` (3 commits from `a90f495e43`, 6 files +761/−60;
  cumulative F2 9 files +3,746/−1, stack 17 files +6,828/−7).
  Fail-before 4 new pins at import on pass-2 code. Read-only shared
  view from sanitized allowlist (view-only included, private
  not_found, view == copy payload, discovery seam on screen, library
  material refs resolve — walk-found), fresh-copy changes vs
  sanitized baseline (copy reads as copy, no dropped-field names,
  real edits show), migration 556 dup-claim repair +
  hasFamilyTables index truth, enum vocabulary + component-library
  validation + solver genericised + structural ids part/joint/
  member/case-N. Server family 31/31 + overnight 37/37, frontend
  26/26, eslint + scoped tsc clean (full tsc owed CI). Walk
  exact-final isolated TEST DB: desktop 16 assertions interrupted by
  runtime restart, labelled continuations same DB (copier-tree copy
  note, private not_found, fresh-390 phone 6/6 overflow 390/390);
  backend log-write crashes (disk 94%) named in handoff. Patches
  `f2.patch` 206,772 B + `f2-pass3.patch` 65,022 B reverse-checked.
  No rebase mid-pass; generational verdict triggers parent rebase
  onto post-#3437 main + pin rerun. Ready for defects-only
  re-audit; F3 waits on verdict. Money off, local held.

- 2026-12-25 F2 pass 4: F2-AUDIT-3 defects 1–2 closed, head
  `03e530eaed` (2 commits from `a67c57eadf`, 4 files +387/−20;
  cumulative F2 9 files +4,113/−1, stack 17 files +7,195/−7).
  Fail-before 3 new pins on pass-3 code (31 pass / 3 fail).
  Allowlist completeness sweep (378 solver/catalogue props keys,
  enum vocabularies, id-reference genericisation, 49 named drops
  with reasons, derived completeness pin), catalogue joint
  view == copy + fatigue re-run PASS, material entries valid IR,
  shared view renders solver inputs; rename diffs against the
  generic copy name. Server family 34/34 + overnight 37/37 =
  71/71, frontend 26/26, eslint + scoped tsc clean (full tsc
  owed CI). Walk exact-final isolated TEST DB: desktop 13
  assertions, fresh-390 phone continuation 3/3 overflow 390/390;
  backend quota crashes/restarts named in handoff. Patches
  `f2.patch` 231,529 B + `f2-pass4.patch` 33,084 B
  reverse-apply checked. Ready for defects-only re-audit; F3
  waits on verdict. Money off, local held.

- 2026-12-25 F2 pass 5: F2-AUDIT-4 defects 1–3 closed, head
  `eca6382d2d` (1 commit from `03e530eaed`, 2 files +514/−16;
  cumulative F2 9 files +4,611/−1, stack 17 files +7,693/−7).
  Fail-before 33 pass / 4 fail, 63 declared keys unaccounted.
  Completeness derivation covers validator-schema/catalogue.js/
  direct-read sources carried-or-named-dropped, presence keys
  sanitized, 80-key cap fixed. Server family 38/38 + overnight
  37/37 = 75/75, frontend 26/26, eslint + scoped tsc clean
  (full tsc owed CI). Walk quota-blocked, resumed after disk
  cleanup (22 non-wild-sweep `.next` deleted, used 187G→173G,
  writes restored): desktop 17 assertions, fresh-390
  continuation 3/3 overflow 390/390, screenshots
  `f2/screenshots-pass5/` (4). Patches `f2.patch` 260,229 B +
  `f2-pass5.patch` 38,381 B reverse-checked. Ready for
  defects-only re-audit; F3 waits on verdict. Money off, local
  held.
- 2026-12-25 F2 pass 6: F2-AUDIT-5 defects 1–2 closed, head
  `2080f91797` (1 commit from `eca6382d2d`, 2 files +415/−15;
  cumulative F2 9 files +5,011/−1, stack 17 files +8,093/−7).
  Fail-before 38 pass / 3 fail (`f2/pass6-fail-before.log`).
  Geometry allowlist swept (derivation pin carried-or-named-dropped,
  profile/holes/outline/sections/42 cad-body keys view == copy, copy
  opens re-runs original verdicts except cost.part generic-material
  seam); middle-dot/superscript quantities carry, unknown-unit token
  drops via parseAmount validation. Server family 41/41 + overnight
  37/37 = 78/78, frontend 26/26, eslint + scoped tsc clean (full tsc
  owed CI). Walk exact-final isolated TEST DB desktop 16 assertions,
  phone leg timed out panel attach ×3 in record, fresh-390
  continuation 3/3 overflow 390/390, screenshots PNG+WebP
  `f2/screenshots-pass6/` (8). Patches `f2.patch` 283,808 B +
  `f2-pass6.patch` 27,379 B reverse-checked. Ready for defects-only
  re-audit; F3 waits on verdict. Money off, local held.
- 2026-12-25 F3 first pass: rebase boundary done (#3437 merged main
  `5e5a737579`, stack rebased head `d19d88c887`, pins 78+26). F3 head
  `f74e9599b3` (3 commits, 11 files +987/−5, migration 557). Idea line
  on Threads call/inTurn: prepare shows steps, design/check failed or
  unchecked stops why, print press ask-first (printers.print added) or
  real download, studio music, marketing launch draft nothing sent, no
  selling, resume/undo/unavailable-retry/idempotent/cross-account.
  Server 9/9 new, touched 134/134, FE 3/3, lint 0 errors, full tsc
  owed. Walk exact-final TEST desktop+fresh390 12/12, screenshots
  PNG+WebP f3/screenshots. f3.patch 67,948 B reverse-checked. Ready
  independent audit; F4 waits verdict. Money off, local held.
- 2026-12-25 F3 pass 2: F3-AUDIT-1 defects 1–6 closed, head
  `3a1feb5050` (pass-2 9 files +654/−47, cumulative F3 10 files
  +1,592/−3). Fail-before server 9 pass/7 fail, FE 3/2. Ask-first
  generic press/undo + generic print refused, design recheck every
  press, undo kept-campaign one total, launch words actual, Threads
  stop/cleanup, idempotency fingerprint + 557 repair + cross-process
  claim, panel honesty set. Server idea 16/16, touched 141/141,
  FE 5/5, lint 0 errors, scoped tsc clean, full tsc owed. Walk
  exact-final TEST desktop+fresh390 12/12 screenshots-pass2 (6).
  Patches f3.patch 103,315 B + f3-pass2.patch 62,806 B
  reverse-checked. Ready defects-only re-audit; F4 waits verdict.
  Money off, local held.
- 2026-12-25 F4 first pass: lab notebook head `305f7d3572` (3 commits,
  10 files +1,364/−5, migration 558). RESEARCHER-only sanitized
  entries, supported/refuted/couldnt distinct labels counts reconcile,
  suggest caps/duplicate/declined no-promise, check-myself same inputs
  recorded never overwritten, ask-first suggest/check, Claude seams
  pickNextIdea/avoidRepeat identical. Server notebook 14/14, touched
  58/58, FE 4/4, lint clean, scoped tsc clean, full tsc owed. Walk
  exact-final TEST seeded 5 statuses + private plant desktop+fresh390
  12/12 screenshots PNG+WebP f4/screenshots; walk-caught check-press
  10-min hang bounded by availability/health gates + 90s, column
  overflow fixed. f4.patch 85,315 B reverse-checked. Ready independent
  audit; F5 waits verdict. Money off, local held.
- 2026-12-25 F4 pass 2: F4-AUDIT-1 defects 1–4 closed, head
  `bd4bcca9a3` (pass-2 5 files +208/−37, cumulative F4 10 files
  +1,535/−5). Fail-before server 0/3, FE 0/2. Status/version/subject
  sanitizer allowlists deep-scan clean, suggest bare-domain/ß-ss/
  full-hash 10k cap/code-point emoji, 558 index-squat repair matrix,
  panel questions loading + Showing X of Y Show more. Server
  notebook 17/17, touched 61/61, FE 6/6, lint clean, scoped tsc
  clean, full tsc owed. Walk exact-final TEST desktop+fresh390 11/11
  screenshots-pass2 PNG+WebP. Patches f4.patch 96,305 B +
  f4-pass2.patch 26,464 B reverse-checked. Ready defects-only
  re-audit; F5 waits verdict. Money off, local held.
- 2026-12-25 F4 pass 3: F4-AUDIT-2 defects 1–4 closed, head
  `8f699f40f8` (pass-3 5 files +160/−18, cumulative F4 10 files
  +1,677/−5). Fail-before server 0/3, FE 0/1. Version suffix
  vocabulary SECRET absent rc retained, structural host/email/path
  declines decimal/version pending, 558 all-four-index truth +
  other-table squat repair, panel stale-empty labelled. Server
  notebook 20/20, touched 64/64, FE 7/7, lint clean, scoped tsc
  clean, full tsc owed. Walk exact-final TEST desktop+fresh390
  14/14 screenshots-pass3 PNG+WebP. Patches f4.patch 102,690 B +
  f4-pass3.patch 16,678 B reverse-checked. Ready defects-only
  re-audit; F5 waits verdict. Money off, local held.
- 2026-12-25 F4 pass 4: F4-AUDIT-3 defect 1 closed, head
  `30dae695ee` (pass-4 2 files +58/−11, cumulative F4 10 files
  +1,724/−5). Fail-before 20/21. Any scheme://, drive X:/,
  ~/ ../ ./ paths, defanged/unicode-dot hosts declined;
  decimal/version/fraction/and-or/date/e.g./U.S./ratio pending.
  Server notebook 21/21, touched 65/65, FE 7/7, lint clean,
  scoped tsc clean, full tsc owed. Walk exact-final TEST
  desktop+fresh390 13/13 screenshots-pass4 PNG+WebP. Patches
  f4.patch 104,979 B + f4-pass4.patch 5,128 B reverse-checked.
  Ready defects-only re-audit; F5 waits verdict. Money off,
  local held.
- 2026-12-25 F4 pass 5: F4-AUDIT-4 defects 1–2 closed, head
  `4d936a6a90` (pass-5 2 files +122/−13, cumulative F4 10 files
  +1,833/−5). Fail-before pass5 pin 0/1. Scheme-colon/defanged
  word-dot-at/middle-bullet/underscore-host/bracket-IPv6/hex-decimal
  IPv4/path-start shapes declined; Dr. Smith titles, time, ratio,
  colon-space, legit set pending. Server notebook 22/22, touched
  66/66, FE 7/7, lint clean, scoped tsc clean, full tsc owed.
  Walk exact-final TEST desktop+fresh390 14/14 screenshots-pass5
  PNG+WebP. Patches f4.patch 110,683 B + f4-pass5.patch 9,644 B
  reverse-checked. Ready defects-only re-audit; F5 waits verdict.
  Money off, local held.
- 2026-12-25 F4 pass 6: F4-AUDIT-5 defect 1 closed, head
  `5ced604d34` (pass-6 2 files +120/−6, cumulative F4 10 files
  +1,947/−5). Fail-before pass6 pin 0/1. NFKC fullwidth, encoded/
  semicolon/collapsed traversal, $(HOME), bare IPv6, octal/hex/
  short numeric IPv4 declined; decimal/version/fraction/title/
  time/ratio/degrees/date pending. Server notebook 23/23, touched
  67/67, FE 7/7, lint clean, scoped tsc clean, full tsc owed.
  Walk exact-final TEST desktop+fresh390 17/17 screenshots-pass6
  PNG+WebP. Patches f4.patch 116,750 B + f4-pass6.patch 9,450 B
  reverse-checked. Ready defects-only re-audit; F5 waits verdict.
  Money off, local held.
- F4 pass 7 built + walked, ready for defects-only re-audit (not
  generational): head `53a8418599`, pass-7 diff 2 files +84/−18,
  cumulative 10 +2,013/−5. Cf invisible-format host/traversal +
  spaced `$( HOME )` declined; version 1.2.3.4, 10.0.0.5 degrees,
  dotted DMY/MDY dates, two-label measurements pending; 127.1 /
  192.168.1 / octal / hex keep declining. Server notebook 24/24,
  touched 68/68, FE 7/7, lint clean, scoped tsc clean, full tsc
  owed. Walk exact-final TEST desktop+fresh390 15/15
  screenshots-pass7 PNG+WebP. Patches f4.patch 120,091 B +
  f4-pass7.patch 9,127 B reverse-checked. F5 waits verdict.
  Money off, local held.
- F4 pass 8 built + walked, ready for defects-only re-audit (not
  generational): head `d3ec2b91c3`, pass-8 diff 2 files +56/−9,
  cumulative 10 +2,060/−5. Mn-invisible host + multi-token
  `$(echo HOME)/secret` declined; version-colon/version-equal,
  café, Dr. Smith pending; bare quad + quad-port keep declining.
  Server notebook 25/25, touched 69/69, FE 7/7, lint clean,
  scoped tsc clean, full tsc owed. Walk exact-final TEST
  desktop+fresh390 13/13 screenshots-pass8 PNG+WebP. Patches
  f4.patch 122,405 B + f4-pass8.patch 6,336 B reverse-checked.
  F5 waits verdict. Money off, local held.
- F4 pass 9 built + walked, ready for defects-only re-audit (not
  generational): head `1a167c82d9`, pass-9 diff 2 files +77/−5,
  cumulative 10 +2,132/−5. Nested/arithmetic/glued/long
  cmd-subst declined balanced-paren structural; prose guards
  pending. Server notebook 26/26, touched 70/70, FE 7/7, lint
  clean, scoped tsc clean, full tsc owed. Walk exact-final TEST
  desktop+fresh390 13/13 screenshots-pass9 PNG+WebP. Patches
  f4.patch 125,222 B + f4-pass9.patch 5,068 B reverse-checked.
  F5 waits verdict. Money off, local held.
- F4 pass 10 built + walked, ready for defects-only re-audit (not
  generational): head `a2f76a1281`, pass-10 diff 2 files +123/−17,
  cumulative 10 +2,238/−5. Env suffix/process/special/expansion/
  ANSI-C/unbalanced-quote shapes declined structural; prose
  `$5/unit`, `$10-20/unit`, `$(heat) change` pending. Server
  notebook 27/27, touched 71/71, FE 7/7, lint clean, scoped tsc
  clean, full tsc owed. Walk exact-final TEST desktop+fresh390
  14/14 screenshots-pass10 PNG+WebP. Patches f4.patch 131,022 B +
  f4-pass10.patch 8,923 B reverse-checked. F5 waits verdict.
  Money off, local held.
- F4 pass 11 built + walked, ready for defects-only re-audit (not
  generational): head `6ca4b66377`, pass-11 diff 2 files +67/−12,
  cumulative 10 +2,293/−5. Suffix separators `+~#=;,` after every
  env token, tilde dir-stack `~+`, price per-unit exactly one
  segment further declines; prose `$5/unit`, `$5/unit-change`,
  `a+b/c`, `x~y/z`, `$(heat) change` pending. Server notebook
  28/28, touched 72/72, FE 7/7, lint clean, scoped tsc clean,
  full tsc owed. Walk exact-final TEST desktop+fresh390 15/15
  screenshots-pass11 PNG+WebP. Patches f4.patch 133,726 B +
  f4-pass11.patch 7,113 B reverse-checked. F5 waits verdict.
  Money off, local held.
- F4 pass 12 built + walked, ready for defects-only re-audit (not
  generational): head `56762fc6f0`, pass-12 diff 2 files
  +115/−16, cumulative 10 +2,392/−5. Glued suffix structural —
  any non-space, non-slash run between env/tilde/price token and
  directly following slash, separator list removed; space breaks
  it, prose `$HOME! change`, `a!b/c`, `x|y/z`, `$5/unit! change`,
  `$5/unit-change`, `x~y/z`, `$(heat) change` pending. Server
  notebook 29/29, touched 73/73, FE 7/7, lint clean, scoped tsc
  clean, full tsc owed. Walk exact-final TEST desktop+fresh390
  16/16 screenshots-pass12 PNG+WebP. Patches f4.patch 138,591 B +
  f4-pass12.patch 9,930 B reverse-checked. F5 waits verdict.
  Money off, local held.
- F4 pass 13 + Ramaj cap 2026-12-26 00:24 ET: link-filter loop
  capped, no re-audit, F5 next. Head kept `e7fcb4fb58` (already
  committed clean) on pass-12 `56762fc6f0`, cumulative 10
  +2,459/−5, worktree clean ports free. Audit-12 encoded-
  whitespace/quoted-suffix shapes closed pass 13 un-audited;
  notebook 30/30 touched 74/74 FE 7/7 lint/scoped clean full
  tsc owed; walk desktop 18/18, fresh-390 incomplete at cap.
  F4 capped-not-generational-auditor-verdict; residual Claude
  final security. Patches f4.patch 142,094 B + f4-pass13.patch
  6,691 B reverse-checked. Money off, local held.
- F5 first pass 2026-12-26: Town Square Society first tab, privacy
  projection, petition/vote integrity, migration 559. Head
  `c5372a7b49` on F4-capped `e7fcb4fb58`, main `5e5a737579`
  unchanged, 12 files +1,995/−23. Server town 13/13, touched
  88/88, frontend panel 4/4 touched 11/11, lint clean, scoped tsc
  1 pre-existing MapView error, full tsc owed. Walk exact-final
  TEST desktop 18/18 + fresh390 overflow 0 + quiet-week fresh DB
  desktop/390, screenshots f5/screenshots 01-08 PNG+WebP.
  Patch f5.patch 118,700 B reverse-checked. Ready independent
  audit, not generational/merged/live. Money off, local held.
- F5 pass 2 2026-12-26: audit-1 material defects 1-4 closed
  (attribution HIGH, false quiet, truncation/counts/panel,
  petition/vote integrity). Head `6da940b60d` on `c5372a7b49`,
  8 files +558/-112, cumulative 13 +2,474/-56. Fail-before
  server 6 pins + frontend 3 pins. Touched 94/94 + 15/15,
  lint clean, full tsc owed. Walk unavailable week / >20 vote /
  petition-after-close 10/10 desktop+fresh390. Patches f5
  153,737 B, f5-pass2 70,220 B reverse-checked. Ready
  defects-only re-audit; F6 waits generational verdict.
- F5 pass3 2026-12-26: audit-2 defects (archived history,
  citizen past-1000, week unavailable lower bound, tested-note
  authorship). Head `bc653c9ffa` on `6da940b60d`, 5 files
  +191/-25, cumulative 13 +2,640/-56. Fail-before server 4 pins
  + frontend 1 pin. Touched 98/98 + 16/16, lint clean, full tsc
  owed. Walk archived waits / decision stays / citizen past
  1000 8/8 desktop+fresh390. Patches f5 165,229 B, f5-pass3
  24,924 B reverse-checked. Ready defects-only re-audit; F6
  waits generational verdict.
- F5 pass4 2026-12-26: audit-3 defects (unavailable-head citizen/
  resident verified page, orphan vote count) closed, head
  `92e001b582`, pass-4 diff 4 +157/-23, cumulative 13
  +2,774/-56. Fail-before server 3 pins. Touched 101/101 +
  17/17, lint clean, full tsc owed. Walk unavailable-head
  citizen 7/7 desktop+fresh390. Patches f5 173,323 B,
  f5-pass4 16,352 B reverse-checked. Ready defects-only
  re-audit; F6 waits generational verdict.
- F6 first pass 2026-12-26: real physics Concordia web. Stated load
  (people/cart/wind, exact labelled numbers) -> engineering check on
  owner's build, holds closeness / fails named part + deterministic
  collapse illustration + replay/reduced-motion, not/couldnt neither
  state, game-load badge separate, place requires current check,
  edit supersedes, migration 560, setting CONCORD_WORLD_REAL_PHYSICS
  default off server+client, stored-owner inhabit hardening.
  Head `e0bf1a714e` (main drifted to `efb1a5509d`, stack rebased
  conflict-free, pins rerun). Server 44/44 touched, frontend panel
  5/5 + workshop 54/54, lint clean, full tsc owed. Walk TEST bridge
  desktop 15/15 + fresh390 overflow 0 + setting-off refused,
  screenshots f6/screenshots 01-11 PNG+WebP. Patch f6.patch
  90,502 B reverse-checked. Ready independent audit, not
  generational/merged/live. Money off, local held.

- F6 Pass 2 done 2026-12-26: Audit-1 defects 1-10 closed, head
  `45a72d9c23`, server 52/52 frontend 38/38, walk 24/24 +
  setting-off real page, patches reverse-checked. Ready defects-only
  independent re-audit; F7 waits generational verdict.
- F6 Pass 3 done 2026-12-26: Audit-2 migration-560 defect closed
  (non-table squats renamed aside preserved, constraint table
  rebuilt), head `de3eb853bb`, server 53/53 frontend 38/38, walk
  desktop 4/4 + fresh-390 9/9 squat shapes seeded, patches
  reverse-checked. Ready defects-only independent re-audit; F7
  waits generational verdict.
- F6 Pass 4 done 2026-12-26: Audit-3 migration-560 defects closed
  (extra objects detached aside, collate/predicate exact, FK-safe
  rename-aside rebuild, temp squats), head `1965b53214`, server
  54/54 frontend 38/38, walk desktop 4/4 + fresh-390 8/8, patches
  reverse-checked. Ready defects-only independent re-audit; F7
  waits generational verdict.
- F6 Pass 5 done 2026-12-26: Audit-4 migration-560 defects closed
  (schema-qualified trigger ON + body refs detach aside, ensure
  converges), head `61636aa390`, server 55/55 frontend 38/38,
  walk desktop 4/4 + fresh-390 9/9, patches reverse-checked.
  Ready defects-only independent re-audit; F7 waits generational
  verdict.
- F6 Pass 6 done 2026-12-26: Audit-5 migration-560 defects closed
  (comments as whitespace ON/body/schema-dot gaps, comma-join +
  parenthesized factors detach, literals verbatim), head
  `f29c1a4943`, server 56/56 frontend 38/38, walk desktop 9/9 +
  fresh-390 9/9, patches reverse-checked. Ready defects-only
  independent re-audit; F7 waits generational verdict.
- F6 Pass 7 done 2026-12-26: Audit-6 migration-560 defects closed
  (nested-paren comma factors walk out to opening FROM/JOIN,
  SELECT veto; INDEXED BY canonical hint dropped detached, other
  tables' hints preserved), head `6a90865ab8`, server 57/57
  frontend 38/38, walk desktop 9/9 + fresh-390 9/9, patches
  reverse-checked. Ready defects-only independent re-audit; F7
  waits generational verdict.
- F6 Pass 8 done 2026-12-26: Audit-7 migration-560 defects closed
  (IDENT doubled-quote escapes both forms; alias/index/rename
  whole), head `52a1d7303f`, server 58/58 frontend 38/38, walk
  desktop 10/10 + fresh-390 10/10, patches reverse-checked.
  Ready defects-only independent re-audit; F7 waits generational
  verdict.
- F6 Pass 9 done 2026-12-26: Audit-8 migration-560 defects closed
  (non-ASCII bare + single-quoted identifiers detach aside;
  literals/comments/other tables verbatim), head `180681df29`,
  server 59/59 frontend 38/38, walk desktop 10/10 + fresh-390
  10/10, patches reverse-checked. Ready defects-only
  independent re-audit; F7 waits generational verdict.
- F6 Pass 10 done 2026-12-26: Audit-9 migration-560 defect closed
  (zero-gap quoted identifiers detach aside; gaps empty only
  before quoted/masked-sq tokens, never bare words;
  literals/comments verbatim), head `4a59418d5c`, server 60/60
  frontend 38/38, walk desktop 10/10 + fresh-390 10/10, patches
  reverse-checked. Ready defects-only independent re-audit; F7
  waits generational verdict.
- F6 pass11 (Audit-10 migration defects: escaped-quote
  other-table whole-identifier guard + UPSERT arbiters on aside
  snapshots), head `6636d3f0bc`, server 61/61 frontend 38/38,
  walk desktop 11/11 + fresh-390 11/11, patches
  reverse-checked. Ready defects-only independent re-audit; F7
  waits generational verdict.
- F6 pass12 (Audit-11 migration defect: attempted arbiters only
  where a detached ON CONFLICT target needs them), head
  `12df1b2060`, server 62/62 frontend 38/38, walk desktop 13/13
  + fresh-390 13/13, patches reverse-checked. Ready
  defects-only independent re-audit; F7 waits generational
  verdict.
- F6 GENERATIONAL 2026-12-26 (Audit-12, 12 passes): head
  `12df1b2060`, server 62/62 frontend 38/38, walk 13/13 + 13/13.
  Loop stopped, no Pass 13.
- F7 first pass done 2026-12-26: shared computers draft-only,
  stays off, own machines only. Stack rebased onto main
  `312a512727` (base `bb943f2f26`), head `1a71d9b708`, 15 files
  +1,564/−0, server 20/20 touched 46/46+21/21, frontend 4/4,
  walk 15/15 desktop+fresh390 simulated TEST machine, flag-off
  routes 404 + honest-off panel, patches reverse-checked.
  Ready independent security audit; not generational. Merge only
  Claude + Ramaj both say so. Archive after F7 verdict.
- F7 pass2 (Audit-1 defects 1–10) 2026-12-26: head `db3a1f8448`,
  server 29/29 touched 55/55+21/21, frontend 7/7 siblings 29/29,
  walk 22/22 desktop+fresh390 (flag-off malformed, corrupt-head,
  remove-leased), patches reverse-checked. Ready defects-only
  security re-audit; generational draft verdict → archive.
  Draft stays off; merge only Claude + Ramaj both say so.
- F7 pass3 (Audit-2 defects 1–2) 2026-12-26: head `7adc0408f1`,
  server 31/31 touched 57/57+21/21, frontend 29/29, walk 18/18
  desktop+fresh390 (legacy-lease heartbeat, remove-then-claim,
  pause-then-claim), patches reverse-checked. Ready defects-only
  security re-audit; generational draft verdict → archive.
  Draft stays off; merge only Claude + Ramaj both say so.
- F7 pass4 (Audit-3 expired lease) 2026-12-26: head `34bb46550e`,
  server 32/32 touched 58/58+21/21, frontend 29/29, walk 17/17
  desktop+fresh390 (expired heartbeat/complete lease_expired +
  requeued, live beat extends), patches reverse-checked. Ready
  defects-only security re-audit; generational draft verdict →
  archive. Draft stays off; merge only Claude + Ramaj both say so.
- F7 pass5 (Audit-4 attempts-cap copy) 2026-12-26: head
  `c277a7f8fc`, server 33/33 touched 59/59+21/21, frontend 29/29,
  walk 17/17 desktop+fresh390 (cap heartbeat/complete say used
  its attempts + failed attempts 3, under-cap queued again),
  patches reverse-checked. Ready defects-only security re-audit;
  generational draft verdict → archive. Draft stays off; merge
  only Claude + Ramaj both say so.
