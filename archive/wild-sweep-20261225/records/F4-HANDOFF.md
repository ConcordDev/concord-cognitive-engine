# F4 Lab notebook — first pass handoff

**Not generational. Ready for independent audit.** Local held, money off,
no push/PR/merge/deploy/Tailscale. Live research cycle not claimed
(brains offline, intensity off in walk); entries in walk are seeded TEST
claims, labelled as such in the walk DB only.

## Head / files

- Stack base main `5e5a737579`, F3 generational head `3a1feb5050` →
  F4 head `305f7d3572cc8d24421f71147efcf110ef92cd3f`, 3 commits
  (`24ab90cffa` backend, `b3525448e3` screens, `305f7d3572` walk polish).
- 10 files, +1,364/−5: migration `558_lab_notebook_questions.js` (558
  verified free after 557; questions + checks tables, shape-repairing,
  duplicate-hash repair preserving rows), `server/lib/conkay/research/notebook.js`,
  `server/emergent/solver-research-cycle.js` (Claude seams only),
  `server/lib/ask-first.js`, `server/domains/research.js`,
  `server/tests/conkay-lab-notebook.test.js`,
  `Notebook.tsx` + test, `ResearchDesk.tsx`, `desk.css`.
- `f4.patch` 85,315 B, sha256
  `222023c0029084d7b32ffedc18e36a18069d9e6032a810f7d5b2a4d24851e998`,
  reverse-apply checked against head.

## What it does

- **Concord's notebook** tab in the Research desk (tab id `notebook`,
  key `b`), separate from Claims (person's own). Signed-in reading —
  named choice.
- Entries are the solver-research cycle's claims under RESEARCHER
  (`concord-solver-research`) only, allowlist projection: model/provider/
  seed/path/free-form detail stripped; idea rewritten from validated
  hypothesis; engine name + token-validated version; evidence SHA only
  when valid 64-hex; DTU link only for supported/refuted with valid
  `dtu_…` id.
- Status mapping: supported/refuted are verdicts; `not_computed`,
  `failed`, `no_hypothesis`, unknown → couldn't-be-tested with distinct
  plain labels, never refuted. Counts reconcile
  total = supported + refuted + couldnt; refuted stamp same size/prominence.
  Filters with true counts, pagination "Showing X of Y" + Show more
  (page max 50).
- **Suggest a question:** signed-in, 10–280 chars, links declined,
  declined rows saved with reason visible only to suggester (empty →
  error, no row), normalized duplicate returns existing (incl. at cap),
  cross-person identical words separate and never revealed, rolling
  24h cap 5 rows/person (declined counted), immediate transaction +
  busy timeout so concurrent duplicate makes one row. Suggesting
  triggers no run, writes no claim, pending copy makes no promise/ETA.
  Own questions owner-only.
- **Check this myself:** signed-in; private/other claim `not_found`;
  no recorded hypothesis → `no_test_recorded`, no engine run; same
  experiment request/inputs incl. comparedTo, fresh run; recorded
  verdict compared, never overwritten; no claim/DTU written; engine
  unavailable/unhealthy/throw/FAIL/non-comparable →
  `couldnt_test_now`, never refuted; every attempt recorded in
  `lab_notebook_checks`; rolling cap 10/day; DB running-claim prevents
  double-run, stale running expires 900s. Walk polish bounded the press:
  availability (`reachableEngines`) + engine health (`engineIsWell`)
  gates first, 90s/run cap — before this a press could wait the daily
  cycle's 10 minutes (walk-caught).
- Intensity copy honest: list returns autonomy level + plain note, no
  daily promise when off/idle; autonomy semantics unchanged.
- Ask-first: `research.notebook-suggest` + `research.notebook-check`
  (bridge HIGH pinned); reading list/get not ask-first.
- Claude seams in the cycle, behaviour-identical, pins cover prompt/
  dedupe: `avoidRepeat(past)` (tested-key dedupe + prompt past list
  capped 20), `pickNextIdea({names,past,think})`.
- Panel: ruled lab-page look, verdict stamps, entry setup/inputs/
  comparedTo/prediction/measured/engine/evidence/DTU/check inline,
  question box with counter + own questions/status/reason, error state
  with retry (never false-empty), stale label on refresh failure with
  entries present, honest empty state, react-query data layer per desk
  pattern, controls ≥44px, notebook text ≥14px. Walk polish fixed
  side-column horizontal overflow from unbreakable declined question.

## Tests

- Fail-before: `f4/fail-before.log` (new server test failed import —
  migration/lib absent).
- Server notebook **14/14** (13 + availability-gate pin); touched suite
  notebook + solver-research-cycle + nextgen-research-ledger +
  autonomy-proof-run + research-claims **58/58**.
- Frontend Notebook **4/4**. Server + frontend ESLint changed files
  clean (ResearchDesk line-85 set-state warning pre-existing).
- Scoped TypeScript clean (`f4/tsconfig.scoped.json`); full-app
  TypeScript owed CI/memory — not claimed.

## Walk (exact-final, TEST data)

- Isolated DB `f4/devdata/concord.db`, intensity off, 6 seeded TEST
  claims (supported/refuted/not_computed/failed/no_hypothesis under
  researcher + private plant under walk account, planted model string).
- `f4/walk.mjs` final run **12/12** (`f4/walk-final.out`): counts
  5 = 1+1+3 private plant absent model stripped, stamps, evidence +
  solver + honest intensity, refuted/couldnt filters, suggest pending
  no-promise, duplicate once, too-long declined, desktop overflow
  1440, check honest couldnt-test-now (solver unavailable here,
  recorded stands), fresh-load 390 overflow 390 + refuted filter.
  Console errors 12 (401 auth-refresh noise, expected).
- Screenshots PNG+WebP `f4/screenshots/` (5), viewed.
- Walk-environment disclosure: `pdfjs-dist` was missing from this
  worktree's `node_modules` (package.json requires 4.10.38); hardlinked
  copy from sibling worktree (same version) for the walk, removed after.
  Ignored `node_modules` only, no repo change. Generated
  `next-env.d.ts` dev diff restored. Servers stopped, ports 3000/5050
  free. `/tmp` tmpfs full — workspace TMPDIR used throughout.

## Gaps / seams for Claude + auditor

- Claude: next-idea picking + repeat prevention behind
  `pickNextIdea`/`avoidRepeat`; final look/security.
- Kay suggest/check not walked live (brains offline); ask-first +
  action-level pins only.
- Live cycle entries not proven — walk entries are seeded TEST claims;
  a real supported/refuted DTU link unclicked.
- Check press with a real available engine unproven on this VM
  (pandapower unavailable here); mocked-run pins cover verdict path.
- Full-app typecheck owed. Signed-in-only reading is a named choice
  for Ramaj/Claude to revisit.

## Pass 2 (F4-AUDIT-1 defects 1–4)

**Not generational. Ready for defects-only independent re-audit.**
Local held, money off, no push/PR/merge/deploy/Tailscale/deletion.
Head `bd4bcca9a3` (backend `5ce3da5bba`, screens `bd4bcca9a3`) on
first-pass `305f7d3572`; pass-2 diff 5 files +208/−37, cumulative F4
10 files +1,535/−5. Fail-before: server pass2 pins 0/3
(`f4/pass2-fail-before.log`), frontend pass2 pins 0/2
(`f4/pass2-fe-fail-before.log`).

1. **Sanitizer allowlists.** Entry + recorded status allowlisted
   (supported/refuted/not_computed/failed/no_hypothesis, else
   `unknown` couldnt); `counts.byStatus` known keys + aggregated
   `unknown`, corrupt status strings never surface. Engine version
   numeric/version-shaped only (`3.1.2`, `v2.0`, `17.4.0-rc1`),
   provider/model token drops. No-hypothesis subject fallback is
   generic — paths/domains/model words in a corrupt subject cannot
   launder. Deep-scan pin: SECRET shapes + bare domain absent
   list/get, valid version retained.
2. **Suggest edges.** Bare-domain/email/path link detection declined;
   ß/ẞ→ss (æ/œ too) folding duplicate; full normalized text hashed
   and stored under a sane 10,000 code-point input cap — distinct
   >5,000-char declined questions are distinct rows, stored text not
   silently truncated, over-cap returns `question_too_long` nothing
   saved; length counted in code points server + panel counter
   (200 🔥 + words pending).
3. **Migration 558 index repair.** Wrong-shape named indexes
   (non-unique/wrong-columns/missing-partial hash squat and peers)
   dropped and rebuilt, rows preserved; `hasNotebookTables` verifies
   hash unique+partial+columns and user-index columns; ensure
   idempotent. Matrix pin four squat shapes.
4. **Panel questions.** Infinite query limit 20: loading reads
   "Reading your suggested questions…" never "None yet",
   "Showing X of Y" + Show more (remaining count) from total/hasMore,
   stale label on refresh failure with rows present, suggest
   invalidates the questions query.

Tests exact at head: server notebook **17/17**, touched suite
notebook + solver-research-cycle + nextgen-research-ledger +
autonomy-proof-run + research-claims **61/61** (58 basis + 3 new);
frontend Notebook **6/6**; server + frontend ESLint changed clean;
scoped tsc clean; full-app tsc owed CI/memory.

Walk exact-final (`f4/walk-pass2.mjs`, isolated TEST DB seeded 25 own
questions old timestamps + corrupt TEST claim): **11/11** desktop
1440 + fresh-load 390 — questions loading (delayed read intercept)
not None-yet, Showing 20 of 28 → Show more 28 of 28, corrupt claim
sanitized no SECRET/no-verdict label, bare domain declined, ß saved
ss duplicate once, emoji counter 29 code points, 200-emoji pending,
desktop overflow 1440, fresh 390 pagination + Show more overflow
390. Screenshots PNG+WebP `f4/screenshots-pass2/` (4), viewed.
Console errors 10 (401 auth-refresh noise). Walk attempts: assertion
script fixes only (old too-long row in list, loading-delay timing,
own declined question legitimately showing its domain, emoji regex
surrogate) — rerun exact-final code 11/11, failures in session
record. `pdfjs-dist` hardlinked sibling copy (same 4.10.38) for walk,
removed after; generated `next-env.d.ts` restored; servers stopped,
ports 3000/5050 free; workspace TMPDIR used.

Patches: `f4.patch` 96,305 B sha256 `06cab8e8…2267`,
`f4-pass2.patch` 26,464 B sha256 `6ea45abf…d34`, both
reverse-apply checked at head.

Seams unchanged: Kay unwalked brains offline, live cycle/real DTU
unclicked seeded TEST, real-engine check unproven here, full tsc CI,
signed-in reading named choice, planted-DTU store-existence Claude
seam. F5 waits on defects-only re-audit verdict.

## Pass 3 (F4-AUDIT-2 defects 1–4)

**Not generational. Ready for defects-only independent re-audit.**
Local held, money off, no push/PR/merge/deploy/Tailscale/deletion.
Head `8f699f40f8` (backend `fdbed57add`, screens `8f699f40f8`) on
pass-2 `bd4bcca9a3`; pass-3 diff 5 files +160/−18, cumulative F4
10 files +1,677/−5. Fail-before: server pass3 pins 0/3
(`f4/pass3-fail-before.log`), frontend pass3 pin 0/1
(`f4/pass3-fe-fail-before.log`).

1. **Version suffix vocabulary.** Suffix segments only
   alpha/beta/rc/dev/preview/build (optional digits) or numeric,
   repeated groups allowed: `1.0-SECRETmodel`, `1.0+SECRETbuild`,
   `v2-SECRET` drop (absent deep scan); `17.4.0-rc1`,
   `2.0.0-alpha.2`, `2.0.0-beta+build.7`, `2.0-dev20261225`,
   `2.0-preview3` retained.
2. **Structural link/host/path detection.** TLD list replaced:
   dotted host any final label (`secret.technology`,
   `secret.museum`), spaced dotted host (`example . com`),
   email-shaped (`secret@host`), absolute Unix (`/etc/passwd`),
   Windows (`C:\secret\file`), UNC (`\\secretserver\share`),
   `localhost:3000`, IPv4 `127.0.0.1` all declined as links.
   Decimal `1.6 versus 0.8` and version `3.1.2` questions stay
   pending (numeric dotted labels are not hosts).
3. **Migration 558 index truth complete.** `hasNotebookTables`
   verifies all four expected indexes (table/columns/unique/
   partial), incl. wrong-shape `idx_notebook_checks_claim`;
   drop/recreate finds the named index in `sqlite_master` and
   drops it wherever it squats (other-table squat matrix all four
   names), ensure idempotent, rows preserved. 558 unlanded.
4. **Panel stale-empty.** Questions refresh failure with a
   previously empty list renders stale label above "None yet",
   never bare; entries empty branch same label.

Tests exact at head: server notebook **20/20**, touched suite
notebook + solver-research-cycle + nextgen-research-ledger +
autonomy-proof-run + research-claims **64/64** (61 basis + 3 new);
frontend Notebook **7/7**; server + frontend ESLint changed clean;
scoped tsc clean; full-app tsc owed CI/memory.

Walk exact-final (`f4/walk-pass3.mjs`, isolated TEST DB
`f4/devdata`, fresh TEST accounts, questions aged past daily cap
in TEST DB between decline shapes): **14/14** desktop 1440 +
fresh-load 390 — fresh empty no stale label, refresh-failure
stale-empty labelled desktop + phone (screenshots viewed, label
visible both), 8 link/path shapes declined, decimal + version
pending, desktop overflow 1440, phone overflow 390. Screenshots
PNG+WebP `f4/screenshots-pass3/` (4). Console errors 14
(401 auth-refresh noise). Walk reruns: first two runs' stale
screenshots below fold/toast-obscured, script scroll/dismiss
fixed, rerun exact-final code 14/14 fresh accounts each time.
`pdfjs-dist` hardlinked sibling copy (same 4.10.38) for walk,
removed after; generated `next-env.d.ts` restored; servers
stopped, ports 3000/5050 free; workspace TMPDIR used.

Patches: `f4.patch` 102,690 B sha256 `8f3e28d3…7095e3`,
`f4-pass3.patch` 16,678 B sha256 `fa325506…2162`, both
reverse-apply checked at head.

Seams unchanged: Kay unwalked brains offline, live cycle/real DTU
unclicked seeded TEST, real-engine check unproven here, full tsc
CI, signed-in reading named choice, planted-DTU store-existence
Claude seam. F5 waits on defects-only re-audit verdict.

## Pass 4 (F4-AUDIT-3 defect 1)

Local held, money off, no push/PR/merge/deploy/Tailscale/deletion.
Head `30dae695ee` (backend only) on pass-3 `8f699f40f8`; pass-4
diff 2 files +58/−11, cumulative F4 10 files +1,724/−5.
Fail-before: pass4 pin 20/21 (`f4/pass4-fail-before.log`, pristine
pass-3 code via stash).

1. **Link/path structural holes closed.** Any `scheme://` declines
   (`file:///etc/passwd`, `gopher://…`), drive-letter `X:/` or `X:\`
   (`C:/secret/file`), `~/` and `../`/`./` path starts, defanged
   `[.]`/`(.)`/`[dot]`/`(dot)` and unicode dots (U+3002, U+FF0E,
   U+2024, U+FF61) normalized to "." before host detection
   (`secret[.]technology`, `secret。technology` declined).
2. **No over-decline.** Decimals, versions, fractions (`1/2 load`),
   `and/or`, dates (`2026-12-25`, `12/25/2026`) stay pending;
   probe-found pre-existing over-declines fixed same pin:
   abbreviation chains (`e.g. heating`, `U.S. grid` — spaced-host
   label after "x." excluded) and ratios (`3:2` — host:port needs a
   letter-led host) pending. Extra probe shapes declined:
   `[dot]`/`(dot)`, `hxxps://`, `D:/`, `~\`, `../../`, `(../…)`,
   U+2024 dot; pending `kg/m3`, `50/50`, `heat/cooling`.

Tests exact at head: server notebook **21/21**, touched suite
notebook + solver-research-cycle + nextgen-research-ledger +
autonomy-proof-run + research-claims **65/65** (64 basis + 1 new);
frontend Notebook **7/7**; server + frontend ESLint changed clean;
scoped tsc clean; full-app tsc owed CI/memory.

Walk exact-final (`f4/walk-pass4.mjs`, isolated TEST DB
`f4/devdata`, fresh TEST accounts, questions aged past daily cap
in TEST DB between shapes): **13/13** desktop 1440 + fresh-load
390 — 6 audit shapes declined as links, fraction/and-or/date/
decimal pending, desktop overflow 1440, phone home-path declined
+ fraction pending overflow 390. Screenshots PNG+WebP
`f4/screenshots-pass4/` (3, phone viewed: decline + pending
visible). Console errors 10 (401 auth-refresh noise).
`pdfjs-dist` hardlinked sibling copy (4.10.38) for walk, removed
after; generated `next-env.d.ts` restored; servers stopped,
ports 3000/5050 free; workspace TMPDIR used.

Patches: `f4.patch` 104,979 B sha256 `611cb89d…c398`,
`f4-pass4.patch` 5,128 B sha256 `f285c18a…8199`, both
reverse-apply checked at head.

Seams unchanged: Kay unwalked brains offline, live cycle/real DTU
unclicked seeded TEST, real-engine check unproven here, full tsc
CI, signed-in reading named choice, planted-DTU store-existence
Claude seam. Ready defects-only re-audit; F5 waits verdict.
Not generational.

## Pass 5 (F4-AUDIT-4 defects 1–2)

Local held, money off, no push/PR/merge/deploy/Tailscale/deletion.
Head `4d936a6a90` (backend only) on pass-4 `30dae695ee`; pass-5
diff 2 files +122/−13, cumulative F4 10 files +1,833/−5.
Fail-before: pass5 pin 0/1 (`f4/pass5-fail-before.log`,
`javascript:alert(1)` pending on pass-4 code).

1. **Scheme-colon / defanged / IP / path-start holes closed.**
   Scheme-colon token no space after colon (`javascript:alert(1)`,
   `data:text/plain;base64,…`, `tel:+…`, `magnet:?xt=…`,
   `https:secret`) declined; time `12:30`, ratio `3:2` and
   colon-space prose (`Note: heating`) stay pending. Word
   `dot`/`at` defanged forms and middle/bullet dots between host
   labels normalized (`secret dot technology`,
   `secret at host dot technology`, `secret·technology`,
   `secret•technology`; `3 N·m` unit and `kg·m/s` stay pending);
   underscore host labels (`secret_host.technology`); bracket
   IPv6 (`[::1]`, `[2001:db8::1]`), hex IPv4 (`0x7f000001`) and
   decimal IPv4 in range (`2130706433`); path starts `~secret/file`,
   single-segment `/secret`, drive-relative `C:secret\file` /
   `C:secret/file`, root backslash `\secret\file`, env-var
   `%USERPROFILE%\secret`, `$HOME/secret`, `${HOME}/secret`.
   Probe extras declined sms:/about:/blob:/secret-at-host/
   dot-co-dot-uk/my_host/zone-IPv6/~root//etc/D:secret/%APPDATA%/
   $SECRET_HOME; probe-found `3.5kW/2.5kW` ratio over-decline fixed
   (dotted-token first label must carry a letter) and pinned.
2. **Title abbreviations pending.** `Dr. Smith`, `Prof. Johnson`,
   `St. Louis`, `Mr./Mrs./Ms.` + capitalized word stay pending
   (spaced-host rule excludes title/abbreviation labels incl.
   approx/etc/fig/no/vs); legit set pinned: decimal, version,
   fraction, and/or, date, e.g., U.S., ratio, kg/m3, 50/50,
   heat/cooling, approx., No. 5, AC/DC, W/m2K, N·m, kW ratio.

Tests exact at head: server notebook **22/22**, touched suite
notebook + solver-research-cycle + nextgen-research-ledger +
autonomy-proof-run + research-claims **66/66** (65 basis + 1 new);
frontend Notebook **7/7**; server + frontend ESLint changed clean;
scoped tsc clean; full-app tsc owed CI/memory.

Walk exact-final (`f4/walk-pass5.mjs`, isolated TEST DB
`f4/devdata`, fresh TEST accounts, questions aged past daily cap
in TEST DB between shapes): **14/14** desktop 1440 + fresh-load
390 — 7 scheme/defanged/IP/path shapes declined as links,
Dr. Smith + Prof. Johnson + colon-space + ratio pending, desktop
overflow 1440, phone javascript: declined + Dr. Smith pending
overflow 390. Screenshots PNG+WebP `f4/screenshots-pass5/` (3,
phone + desktop viewed: decline + title pending visible).
Console errors 10 (401 auth-refresh noise). `pdfjs-dist`
hardlinked sibling copy (4.10.38) for walk, removed after;
generated `next-env.d.ts` restored; servers stopped, ports
3000/5050 free; workspace TMPDIR used.

Patches: `f4.patch` 110,683 B sha256 `c5a74237…2fa5`,
`f4-pass5.patch` 9,644 B sha256 `c997c0ca…be98`, both
reverse-apply checked at head.

Seams unchanged: Kay unwalked brains offline, live cycle/real DTU
unclicked seeded TEST, real-engine check unproven here, full tsc
CI, signed-in reading named choice, planted-DTU store-existence
Claude seam. Ready defects-only re-audit; F5 waits verdict.
Not generational.

## Pass 6 (F4-AUDIT-5 defect 1)

Local held, money off, no push/PR/merge/deploy/Tailscale/deletion.
Head `5ced604d34` (backend only) on pass-5 `4d936a6a90`; pass-6
diff 2 files +120/−6, cumulative F4 10 files +1,947/−5.
Fail-before: pass6 pin 0/1 (`f4/pass6-fail-before.log`, fullwidth
host pending on pass-5 code).

1. **Normalization structural in `linkLike`.** NFKC first (fullwidth
   host/scheme/slash/colon/at meet plain grammar), bounded repeat
   percent-decode of ASCII bytes (encoded traversal `..%2f`,
   `%2e%2e/`, `%2e%2e%2f`, double-encoded `%252e…`, encoded host
   dot `secret%2etechnology`; lone `%` in "50% of" stays), overlong
   UTF-8 slash/backslash bytes and unicode slashes normalized,
   semicolon dot segments (`..;/`) and collapsed dot runs
   (`....//`) become traversal. Env command substitution
   `$(HOME)/secret` declined with the other env starts.
2. **Bare IPv6 + numeric IPv4 forms.** `::` compression (`::1`)
   and four-plus colon hex groups (letter or six-plus) declined;
   time/ratio single colon pending. Octal (`0177.0.0.1`),
   hex-dotted (`0x7f.0.0.1`) and short (`127.1`, `192.168.1`)
   numeric forms declined by radix parse: four labels each within
   a byte are an address; short forms need reserved first octet,
   first label 100+, later label past a byte, or a radix marker,
   and a unit or "version" beside the token keeps it a
   measurement. Legit pinned pending: decimal 1.6, version
   3.1.2 / 17.4.0-rc1 / 127.1-as-version, 100.5 degrees, fraction
   incl. ½, Dr. Smith, 12:30, 3:2 ratio, ellipsis, 50% prose,
   dotted date 2026.12.25.

Tests exact at head: server notebook **23/23**, touched suite
notebook + solver-research-cycle + nextgen-research-ledger +
autonomy-proof-run + research-claims **67/67** (66 basis + 1 new);
frontend Notebook **7/7**; server + frontend ESLint changed clean;
scoped tsc clean; full-app tsc owed CI/memory. Safe/certified/
selling grep on pass-6 diff clean.

Walk exact-final (`f4/walk-pass6.mjs`, isolated TEST DB
`f4/devdata`, fresh TEST accounts, questions aged past daily cap
in TEST DB between shapes): **17/17** desktop 1440 + fresh-load
390 — 10 normalization shapes declined as links (fullwidth host,
::1, octal/short/hex IPv4, encoded/semicolon/collapsed traversal,
$(HOME)), Dr. Smith + version 3.1.2 + 100.5 degrees + 3:2 ratio
pending, desktop overflow 1440, phone ::1 declined + Dr. Smith
pending overflow 390. Screenshots PNG+WebP `f4/screenshots-pass6/`
(3, desktop + phone viewed: decline reason + title pending
visible, no clipping). Console errors 10 (401 auth-refresh
noise). `pdfjs-dist` hardlinked sibling copy (4.10.38) for walk,
removed after; generated `next-env.d.ts` restored; servers
stopped, ports 3000/5050 free; workspace TMPDIR used.

Patches: `f4.patch` 116,750 B sha256 `1a6ea790…cd11`,
`f4-pass6.patch` 9,450 B sha256 `91eaebd3…a7fa`, both
reverse-apply checked at head.

Seams unchanged: Kay unwalked brains offline, live cycle/real DTU
unclicked seeded TEST, real-engine check unproven here, full tsc
CI, signed-in reading named choice, planted-DTU store-existence
Claude seam. Ready defects-only re-audit; F5 waits verdict.
Not generational.

## Pass 7 (F4-AUDIT-6 defects 1–2)

Local held, money off, no push/PR/merge/deploy/Tailscale/deletion.
Head `53a8418599` (backend only) on pass-6 `5ced604d34`; pass-7
diff 2 files +84/−18, cumulative F4 10 files +2,013/−5.
Fail-before: pass7 pin 0/1 (`f4/pass7-fail-before.log`,
`secret\u200b.technology` pending on pass-6 code).

1. **Invisible format characters stripped in link normalizer
   only.** Unicode Cf (zero-width space/joiner, soft hyphen, word
   joiner) removed after NFKC before grammar, so
   `secret\u200b.technology`, `secret.\u200btechnology`,
   `secret\u200d.technology`, `secret\u00ad.technology`,
   `secret\u2060.technology` and `.. \u200b/secret/file` decline;
   question text and counting untouched. Spaced command
   substitution `$( HOME )/secret` (and `${ HOME }`) declined with
   the other env starts.
2. **Numeric over-decline fixed.** Unit/"version" exception now
   applies to every numeric form incl. four-label: `version
   1.2.3.4` and `10.0.0.5 degrees` pend, bare `10.0.0.5` and
   dotted-quad-with-port still decline. Dotted-date exception
   covers DMY/MDY orders (`31.12.2026`, `12.25.2026`) beside YMD.
   Two labels are a decimal (`100.200 hotter`, `192.168 change`
   pend) unless loopback first octet or radix marker (`127.1`,
   `0x7f.1` decline); three-label signal unchanged (`192.168.1`,
   octal/hex forms decline). Legit set pinned pending: Dr. Smith,
   version 3.1.2 / 127.1-as-version, 100.5 degrees, 12:30, 3:2,
   1.6 versus 0.8, e.g.

Tests exact at head: server notebook **24/24**, touched suite
notebook + solver-research-cycle + nextgen-research-ledger +
autonomy-proof-run + research-claims **68/68** (67 basis + 1 new);
frontend Notebook **7/7**; server + frontend ESLint changed clean;
scoped tsc clean; full-app tsc owed CI/memory. Safe/certified/
selling grep on pass-7 diff clean.

Walk exact-final (`f4/walk-pass7.mjs`, isolated TEST DB
`f4/devdata`, fresh TEST accounts, questions aged past daily cap
in TEST DB between shapes): **15/15** desktop 1440 + fresh-load
390 — 7 declines (invisible-format host ×3, invisible traversal,
spaced `$( HOME )`, `127.1`, `192.168.1`), version 1.2.3.4 +
10.0.0.5 degrees + 31.12.2026 + 100.200 + 192.168 pending,
desktop overflow 1440, phone invisible-format host declined +
12.25.2026 pending overflow 390. Screenshots PNG+WebP
`f4/screenshots-pass7/` (3, desktop + phone viewed: decline
reason + date pending visible, no clipping). Console errors 10
(401 auth-refresh noise). `pdfjs-dist` hardlinked sibling copy
(4.10.38) for walk, removed after; generated `next-env.d.ts`
restored; servers stopped, ports 3000/5050 free; workspace
TMPDIR used.

Patches: `f4.patch` 120,091 B sha256 `126cd5c4…55ab`,
`f4-pass7.patch` 9,127 B sha256 `20778ae7…d994`, both
reverse-apply checked at head.

Seams unchanged: Kay unwalked brains offline, live cycle/real DTU
unclicked seeded TEST, real-engine check unproven here, full tsc
CI, signed-in reading named choice, planted-DTU store-existence
Claude seam. Ready defects-only re-audit; F5 waits verdict.
Not generational.

## Pass 8 (F4-AUDIT-7 defects 1–3)

Local held, money off, no push/PR/merge/deploy/Tailscale/deletion.
Head `d3ec2b91c3` (backend only) on pass-7 `53a8418599`; pass-8
diff 2 files +56/−9, cumulative F4 10 files +2,060/−5.
Fail-before: pass8 pin 0/1 (`f4/pass8-fail-before.log`,
`secret\ufe0f.technology` pending on pass-7 code).

1. **Mn invisibles stripped in link normalizer only.** Variation
   selectors (U+FE00–FE0F, U+E0100–E01EF) and combining grapheme
   joiner U+034F removed beside Cf after NFKC, so
   `secret\ufe0f.technology`, `secret\u034f.technology`,
   `secret.\ufe0ftechnology` and astral-VS host decline; visible
   combining marks stay (`café` decomposed pending, emoji+VS16
   pending), stored question byte-identical incl. the Mn char.
2. **Command substitution with an argument declined.** Env-start
   grammar allows multi-token `$(…)` (bounded 80 chars) before the
   slash: `$(echo HOME)/secret`, `$(printf %s HOME)/secret`
   decline; slash must follow `)` directly, so `$(heat) change`
   and `(heat + load) / runtime` stay pending.
3. **Version exception allows separators.** `the version:
   1.2.3.4`, `version = 1.2.3.4`, `Version: 127.1` pend beside
   `version 1.2.3.4`; bare quad `10.0.0.5` and quad-with-port
   `10.0.0.5:8080` keep declining. Legit set pinned pending:
   café combining, emoji VS16, colon-space, 12:30, 3:2, Dr. Smith.

Tests exact at head: server notebook **25/25**, touched suite
notebook + solver-research-cycle + nextgen-research-ledger +
autonomy-proof-run + research-claims **69/69** (68 basis + 1 new);
frontend Notebook **7/7**; server + frontend ESLint changed clean;
scoped tsc clean; full-app tsc owed CI/memory. Safe/certified/
selling grep on pass-8 diff clean.

Walk exact-final (`f4/walk-pass8.mjs`, isolated TEST DB
`f4/devdata`, fresh TEST accounts, questions aged past daily cap
in TEST DB between shapes): **13/13** desktop 1440 + fresh-load
390 — 6 declines (Mn host ×3, cmd-subst ×2, bare quad),
version-colon + version-equal + café + Dr. Smith pending, desktop
overflow 1440, phone Mn host declined + version-colon pending
overflow 390. Screenshots PNG+WebP `f4/screenshots-pass8/` (3,
desktop + phone viewed: phone decline reason + version-colon
pending visible, no clipping). Console errors 10 (401
auth-refresh noise). `pdfjs-dist` hardlinked sibling copy
(4.10.38) for walk, removed after; generated `next-env.d.ts`
restored; servers stopped, ports 3000/5050 free; workspace
TMPDIR used.

Patches: `f4.patch` 122,405 B sha256 `0b90652e…fc4e81`,
`f4-pass8.patch` 6,336 B sha256 `c695f783…a47db`, both
reverse-apply checked at head.

Seams unchanged: Kay unwalked brains offline, live cycle/real DTU
unclicked seeded TEST, real-engine check unproven here, full tsc
CI, signed-in reading named choice, planted-DTU store-existence
Claude seam. Ready defects-only re-audit; F5 waits verdict.
Not generational.

## Pass 9 (F4-AUDIT-8 defect)

Local held, money off, no push/PR/merge/deploy/Tailscale/deletion.
Head `1a167c82d9` (backend only) on pass-8 `d3ec2b91c3`; pass-9
diff 2 files +77/−5, cumulative F4 10 files +2,132/−5.
Fail-before: pass9 pin 0/1 (`f4/pass9-fail-before.log`,
`$(echo $(HOME))/secret` pending on pass-8 code).

**Command-substitution grammar completed structurally.**
`envPathLike` parses `$(…)` with balanced parens (quotes/escapes
honoured), so nested `$(echo $(HOME))/secret`, arithmetic
`$((HOME))/secret`, triple-nested and quoted-paren forms decline;
no body length bound below the 280-char question cap, so a
90-char body declines. Glued prefixes count for every env start:
`x$(echo HOME)/secret`, `x$HOME/secret`, `x${HOME}/secret`,
`x%HOME%/secret` decline. Slash must follow the closing paren
directly, so prose guards stay pending: `$(heat + load) /
runtime`, `$(heat) change`, `(heat + load) / runtime`,
`$(load) / (runtime)`, `x$(heat) change`, version-colon,
Dr. Smith, café combining.

Tests exact at head: server notebook **26/26**, touched suite
notebook + solver-research-cycle + nextgen-research-ledger +
autonomy-proof-run + research-claims **70/70** (69 basis + 1 new);
frontend Notebook **7/7**; server + frontend ESLint changed clean;
scoped tsc clean; full-app tsc owed CI/memory. Safe/certified/
selling grep on pass-9 diff clean.

Walk exact-final (`f4/walk-pass9.mjs`, isolated TEST DB
`f4/devdata`, fresh TEST accounts, questions aged past daily cap
in TEST DB between shapes): **13/13** desktop 1440 + fresh-load
390 — 6 declines (nested, arithmetic, glued cmd-subst, glued
`$HOME`, glued `${HOME}`, 90-char body), prose ×3 + Dr. Smith
pending, desktop overflow 1440, phone nested declined + prose
pending overflow 390. Screenshots PNG+WebP
`f4/screenshots-pass9/` (3, desktop + phone viewed: phone prose
pending + nested decline reason visible, no clipping). Console
errors 10 (401 auth-refresh noise). `pdfjs-dist` hardlinked
sibling copy (4.10.38) for walk, removed after; generated
`next-env.d.ts` restored; servers stopped, ports 3000/5050 free;
workspace TMPDIR used.

Patches: `f4.patch` 125,222 B sha256 `405cea24…db741b`,
`f4-pass9.patch` 5,068 B sha256 `5630d755…2f0f11`, both
reverse-apply checked at head.

Seams unchanged: Kay unwalked brains offline, live cycle/real DTU
unclicked seeded TEST, real-engine check unproven here, full tsc
CI, signed-in reading named choice, planted-DTU store-existence
Claude seam. Ready defects-only re-audit; F5 waits verdict.
Not generational.

## Pass 10 (F4-AUDIT-9 defect)

Local held, money off, no push/PR/merge/deploy/Tailscale/deletion.
Head `a2f76a1281` (backend only) on pass-9 `1a167c82d9`; pass-10
diff 2 files +123/−17, cumulative F4 10 files +2,238/−5.
Fail-before: pass10 pin 0/1 (`f4/pass10-fail-before.log`,
`$HOME-suffix/secret` pending on pass-9 code).

**Env-start grammar completed structurally.** A glued suffix
segment may sit between an env token and the slash:
`$HOME-suffix/secret`, `${HOME}suffix/secret`,
`${HOME}.txt/secret`, `$(echo HOME)suffix/secret`,
`$(echo HOME)-suffix/secret`, `%HOME%suffix\secret`,
`x$HOME-suffix/secret` decline, and `$heat-load/runtime` with them
(consistent with `$HOME/runtime`). Process substitution
`<(echo HOME)/secret` / `>(cat)/secret` parses balanced like
`$(…)`, suffix included. Special/positional parameters
`$9/` `$0/` `$*/` `$$/` `$?/` `$!/` `$-/` decline before a path
segment, while a digit parameter before a per-unit segment stays
a price: `$5/unit`, `$10-20/unit`, `$5/hour` pending.
Parameter-expansion operators decline via the braced form
(`${!HOME}/`, `${#HOME}/`, `${HOME^^}/`, `${HOME/foo/bar}/`), as
does ANSI-C quoting `$'HOME'/secret` (locale `$"HOME"/secret`
with it). An unbalanced quote inside a substitution
(`$(echo don't)/secret`) falls back to a quote-blind balanced
scan; the quote-aware scan still runs first, so quoted-paren
forms keep declining. Prose guards pending: `$5/unit`,
`$10-20/unit`, `$(heat) change`, `$(heat + load) / runtime`,
`<(heat) change`, `$HOME-suffix change`, `${HOME}suffix change`,
`$(don't) change`, Dr. Smith.

Tests exact at head: server notebook **27/27**, touched suite
notebook + solver-research-cycle + nextgen-research-ledger +
autonomy-proof-run + research-claims **71/71** (70 basis + 1 new);
frontend Notebook **7/7**; server + frontend ESLint changed clean;
scoped tsc clean; full-app tsc owed CI/memory. Safe/certified/
selling grep on pass-10 diff clean.

Walk exact-final (`f4/walk-pass10.mjs`, isolated TEST DB
`f4/devdata`, fresh TEST accounts, questions aged past daily cap
in TEST DB between shapes): **14/14** desktop 1440 + fresh-load
390 — 7 declines (suffix-glued `$HOME`, suffix-glued `${HOME}`,
process substitution, positional `$9`, expansion `${HOME^^}`,
ANSI-C `$'HOME'`, unbalanced-quote `$(echo don't)`), prose
`$5/unit` + `$10-20/unit` + `$(heat) change` + Dr. Smith pending,
desktop overflow 1440, phone suffix-glued declined + `$5/unit`
pending overflow 390. Screenshots PNG+WebP
`f4/screenshots-pass10/` (3, desktop + phone viewed: phone
`$5/unit` pending + suffix decline reason visible, no clipping).
Console errors 10 (401 auth-refresh noise). `pdfjs-dist`
hardlinked sibling copy (4.10.38) for walk, removed after;
generated `next-env.d.ts` restored; servers stopped, ports
3000/5050 free; workspace TMPDIR used.

Patches: `f4.patch` 131,022 B sha256 `d4c06e9e…c1869`,
`f4-pass10.patch` 8,923 B sha256 `39378002…678d`, both
reverse-apply checked at head.

Seams unchanged: Kay unwalked brains offline, live cycle/real DTU
unclicked seeded TEST, real-engine check unproven here, full tsc
CI, signed-in reading named choice, planted-DTU store-existence
Claude seam. Ready defects-only re-audit; F5 waits verdict.
Not generational.

## Pass 11 (F4-AUDIT-10 defects 1–3)

Local held, money off, no push/PR/merge/deploy/Tailscale/deletion.
Head `6ca4b66377` (backend only) on pass-10 `a2f76a1281`; pass-11
diff 2 files +67/−12, cumulative F4 10 files +2,293/−5.
Fail-before: pass11 pin 0/1 (`f4/pass11-fail-before.log`,
`$HOME+suffix/secret` pending on pass-10 code).

1. **Suffix separator charset completed.** The glued suffix after
   every env token kind may open/join with `+ ~ # = ; ,` beside
   `. _ -`: `$HOME+suffix/secret`, `$HOME~suffix/secret`,
   `$HOME#suffix/secret`, `$HOME=suffix/secret`,
   `$HOME;suffix/secret`, `$HOME,suffix/secret`,
   `${HOME}+suffix/secret`, `${HOME}~suffix/secret`,
   `$(echo HOME)+suffix/secret`, `%HOME%+suffix\secret`,
   `<(cat)+suffix/secret`, `$'HOME'+suffix/secret` decline, as do
   special/positional `$*+suffix/secret` and `$9+suffix/secret`.
2. **Tilde dir-stack declined.** `~+/secret`, `~+1/secret`,
   `~+suffix/secret` decline beside `~-`/`~-1`; the tilde must open
   the token, so `x~y/z` stays prose.
3. **Price per-unit exception bounded to one segment.**
   `$5/unit/secret`, `$9/unit/secret`, `$10-20/unit/secret`,
   `$5/hour/secret`, `$5.50/unit/secret`, `$5/kWh/secret`,
   `$5/unit/x/y` decline — a further segment after the per-unit
   segment is a path. Prose guards pending: `$5/unit`,
   `$5/unit-change`, `$10-20/unit`, `a+b/c`, `x~y/z`,
   `$(heat) change`, `$HOME+suffix change`,
   `$5/unit, heat/load`.

Tests exact at head: server notebook **28/28**, touched suite
notebook + solver-research-cycle + nextgen-research-ledger +
autonomy-proof-run + research-claims **72/72** (71 basis + 1 new);
frontend Notebook **7/7**; server + frontend ESLint changed clean
(1 pre-existing ResearchDesk warning); scoped tsc clean; full-app
tsc owed CI/memory. Safe/certified/selling grep on pass-11 diff
clean.

Walk exact-final (`f4/walk-pass11.mjs`, isolated TEST DB
`f4/devdata`, fresh TEST accounts, questions aged past daily cap
in TEST DB between shapes): **15/15** desktop 1440 + fresh-load
390 — 7 declines (suffix-separator `$HOME+`, `${HOME}~`,
`$(echo HOME)+`, tilde-stack `~+suffix` + `~+1`, price-depth
`$5/unit/secret` + `$10-20/unit/secret`), prose `$5/unit` +
`$5/unit-change` + `a+b/c` + `x~y/z` + `$(heat) change` pending,
desktop overflow 1440, phone `~+/secret` declined +
`$5/unit-change` pending overflow 390. Screenshots PNG+WebP
`f4/screenshots-pass11/` (3, desktop + phone viewed: phone
tilde-stack decline reason + unit-change pending visible, no
clipping). Console errors 10 (401 auth-refresh noise).
`pdfjs-dist` hardlinked sibling copy (4.10.38) for walk, removed
after; generated `next-env.d.ts` restored; servers stopped, ports
3000/5050 free; workspace TMPDIR used.

Patches: `f4.patch` 133,726 B sha256 `9d63502c…fc201`,
`f4-pass11.patch` 7,113 B sha256 `73350b8e…be36`, both
reverse-apply checked at head.

Seams unchanged: Kay unwalked brains offline, live cycle/real DTU
unclicked seeded TEST, real-engine check unproven here, full tsc
CI, signed-in reading named choice, planted-DTU store-existence
Claude seam. Ready defects-only re-audit; F5 waits verdict.
Not generational.

## Pass 12 (F4-AUDIT-11 defect)

Local held, money off, no push/PR/merge/deploy/Tailscale/deletion.
Head `56762fc6f0` (backend only) on pass-11 `6ca4b66377`; pass-12
diff 2 files +115/−16, cumulative F4 10 files +2,392/−5.
Fail-before: pass12 pin 0/1 (`f4/pass12-fail-before.log`,
`$HOME!suffix/secret` pending on pass-11 code).

**Glued suffix structural, separator list removed.** The suffix
between an env/tilde/price token and the slash is any non-space,
non-slash run with the slash following the run directly; a space
breaks the run, so prose stays prose. Remaining punctuation after
every env token kind declines (`$HOME!suffix/`, `$HOME?suffix/`,
`$HOME%suffix/`, `$HOME^suffix/`, `$HOME&suffix/`,
`$HOME*suffix/`, `$HOME(suffix)/`, `$HOME[suffix]/`,
`$HOME|suffix/`, `$HOME<suffix/`, `$HOME>suffix/`,
`$HOME'suffix'/`, `$HOME"suffix"/`, `` $HOME`suffix`/ ``,
`${HOME}!suffix/`, `${HOME}?suffix/`, `$(echo HOME)!suffix/`,
`%HOME%!suffix\`, `<(cat)!suffix/`, `$'HOME'!suffix/`,
`$*!suffix/`, `$9!suffix/`, `$-!suffix/`), as do punctuation
outside every earlier list (`$HOME§suffix/`, separator-only
`$HOME!/`, backslash `$HOME!suffix\`). Tilde dir-stack segment
takes the same run (`~+a+b/`, `~+#suffix/`, `~+a!b/`, `~+a#b/`,
`~+a=b/`, `~+a;b/`, `~+a,b/`, `~+a~b/`, `~+a§b/`, `~+!/`).
Price second segment likewise (`$5/unit!foo/`, `$5/unit?foo/`,
`$5/unit%foo/`, `$5/unit^foo/`, `$5/unit&foo/`,
`$5/unit*foo/`, `$5/unit(foo)/`, `$5/unit[foo]/`,
`$5/unit|foo/`, `$5/unit§foo/`, `$5/unit!/`,
`$5/unit!foo\`). Negative price judged with digit prices:
`$-5/unit` pending, `$-5/unit/secret` and `$-5/secret` decline.
Prose guards pending: `$HOME! change`, `$HOME? change`,
`$HOME+suffix change`, `a!b/c`, `x|y/z`, `$5/unit! change`,
`$5/unit!foo change`, `$5/unit-change`, `$5/unit, heat/load`,
`x~y/z`, `~+a!b change`, `$(heat) change`, `$-5/unit`.

Tests exact at head: server notebook **29/29**, touched suite
notebook + solver-research-cycle + nextgen-research-ledger +
autonomy-proof-run + research-claims **73/73** (72 basis + 1 new);
frontend Notebook **7/7**; server + frontend ESLint changed clean
(1 pre-existing ResearchDesk warning); scoped tsc clean; full-app
tsc owed CI/memory. Safe/certified/selling grep on pass-12 diff
clean.

Walk exact-final (`f4/walk-pass12.mjs`, isolated TEST DB
`f4/devdata`, fresh TEST accounts, questions aged past daily cap
in TEST DB between shapes, distinct wording per decline shape so
normalized-duplicate detection cannot return an earlier row):
**16/16** desktop 1440 + fresh-load 390 — 7 declines
(`$HOME!suffix`, `${HOME}?suffix`, `$(echo HOME)!suffix`,
`~+a!b`, `~+#suffix`, `$5/unit!foo`, `$5/unit|foo`), prose
`$HOME! change` + `a!b/c` + `x|y/z` + `$5/unit! change` +
`$5/unit-change` + `$(heat) change` pending, desktop overflow
1440, phone `$HOME!suffix` declined + `$5/unit! change` pending
overflow 390. Screenshots PNG+WebP `f4/screenshots-pass12/` (3,
desktop + phone viewed: phone decline reason + unit-change
pending visible, no clipping). Console errors 10 (401
auth-refresh noise). First walk run used same-words decline
shapes and normalized-duplicate returned an earlier declined
row (screenshot showed "already suggested"); rerun exact-final
with distinct wording 16/16. `pdfjs-dist` hardlinked sibling
copy (4.10.38) for walk, removed after; generated
`next-env.d.ts` restored; servers stopped, ports 3000/5050 free;
workspace TMPDIR used.

Patches: `f4.patch` 138,591 B sha256 `9a33ff1b…5a10`,
`f4-pass12.patch` 9,930 B sha256 `1de0c91e…4dd`, both
reverse-apply checked at head.

Seams unchanged: Kay unwalked brains offline, live cycle/real DTU
unclicked seeded TEST, real-engine check unproven here, full tsc
CI, signed-in reading named choice, planted-DTU store-existence
Claude seam. Ready defects-only re-audit; F5 waits verdict.
Not generational.

## Pass 13 + Ramaj cap decision (2026-12-26 00:24 ET)

**Ramaj capped the F4 link-filter loop and ordered move to F5.**
Pass 13 was already committed clean when the cap landed, so that
head is kept as-is: `e7fcb4fb58` on pass-12 `56762fc6f0`, pass-13
diff 2 files +74/−7, cumulative F4 10 files +2,459/−5. Worktree
clean, servers stopped, ports 3000/5050 free, generated
`next-env.d.ts` restored, pdfjs hardlink removed. No re-audit
loop runs. **F4 status: capped — no generational auditor verdict
was issued** (audits 1–12 each found a further link/path shape;
core verified every audit: nothing HIGH, no private-claim leak,
failed never refuted).

Pass 13 closed the F4-AUDIT-12 shapes before the cap:
percent-decoded whitespace (%20/%09/%0a, double-encoded %2520,
encoded NBSP %c2%a0) decodes to a non-space placeholder in a
second normalizer pass so it cannot invent a prose break inside
the glued run, after every token kind (bare/braced/cmd-subst
env, tilde, price); the glued run may contain a quoted segment
carrying a space (`$HOME"a b"/`, `~+"a b"/`, `$5/unit"a b"/`).
Literal space still breaks the run; encoded space with no slash
after the run (`$5/unit%20 change`, `$HOME%20 change`,
`50%20 of load`, `$5/unit%20-change`) and quoted segment with no
slash stay pending. Fail-before pass13 pin 0/1
(`f4/pass13-fail-before.log`). Tests at head: server notebook
**30/30**, touched suite **74/74** (73 basis + 1 new), frontend
Notebook **7/7**, ESLint changed clean both sides, scoped tsc
clean, full-app tsc owed CI/memory. Safe/certified/selling grep
on pass-13 diff clean. Walk exact-final desktop 1440 **18/18**
(11 declines + 6 prose pending + overflow, `f4/walk-pass13.out`,
screenshots-pass13 PNG 01/02); fresh-390 leg did not complete —
cap stop landed mid-walk, phone leg errored/aborted, not rerun
per cap decision. Patches: `f4.patch` 142,094 B sha256
`575c037d…2fb0`, `f4-pass13.patch` 6,691 B sha256
`ebd62cb9…e1e1`, both reverse-apply checked at head.

**Accepted residual for Claude final security** (Ramaj-capped):
any link/path suggest-filter shapes beyond F4-AUDIT-12's
encoded-whitespace/quoted-suffix class (closed in pass 13,
un-audited), plus named seams — literal unicode-space run
breaks, backtick env, two-label private decimal ruling,
quadruple percent-encoding, `%u2215`, unicode separator
word/word, letter folds, ZWJ counting, Kay unwalked brains
offline, live cycle/real DTU seeded TEST, real-engine check
unproven here, full tsc CI, signed-in reading named choice,
planted-DTU store-existence. F5 Town square next. Money off,
local held, no push/PR/merge/deploy.
