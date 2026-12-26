# F4 Lab notebook — build log

- Base F3 generational `3a1feb5050` on main `5e5a737579`, branch
  `local/wild-sweep-held-20261225`, worktree `~/workspace/wild-sweep/wt`.
  Local held, money off, no push/PR/merge/deploy/Tailscale/deletion.
- Read prompt F4, AUDIT F4, F4-PREP whole, F3 handoff inheritance
  (ask-first generic, idempotency, migration repair, claim classes).
- Backend `24ab90cffa`: migration 558 (questions+checks, shape repair,
  duplicate-hash repair), notebook lib (RESEARCHER-only allowlist,
  status mapping, suggest caps/duplicate/declined, check-myself
  same-inputs recorded-never-overwritten), cycle seams
  `pickNextIdea`/`avoidRepeat` behaviour-identical, ask-first
  suggest/check HIGH, research domain actions. Fail-before logged
  `f4/fail-before.log`; server 13/13 then.
- Screens `b3525448e3`: Notebook tab (ruled page, stamps, filters,
  question box, check inline), react-query desk pattern, ≥44px/≥14px.
  FE 4/4, lint clean, scoped tsc clean, full tsc owed.
- Walk attempts: (1) Research compile failed — `pdfjs-dist` missing
  from worktree node_modules (env gap, package.json 4.10.38); symlink
  not followed by turbopack, hardlinked sibling copy used, removed
  after walk. (2) Check press hung >180s — 10-minute cycle timeout on
  a person-waiting press. (3) Suggest race in walk script (prior-run
  question text matched wait) + curly-apostrophe regex — script fixed.
  Runtime restart killed both servers once; restarted, DB intact.
- Walk polish `305f7d3572`: availability + health gates before check
  runs, 90s/run bound, gate pin (server 14/14); side-column overflow
  fix (unbreakable declined question), desktop overflow assert.
- Exact-final walk 12/12 desktop + fresh 390, screenshots PNG+WebP
  viewed, console 12×401 expected. Touched server 58/58, FE 4/4,
  lint clean. Servers stopped, ports free, next-env restored.
- `f4.patch` 85,315 B sha256 222023c0…e998 reverse-checked.
  Ready independent audit; F5 waits verdict. Not generational.
- Pass 2 (audit-1 defects 1–4): backend `5ce3da5bba` status/version/
  subject allowlists, suggest bare-domain/ß/full-hash/code-point
  edges, 558 wrong-shape index repair; screens `bd4bcca9a3`
  questions loading + Showing X of Y pagination. Fail-before server
  0/3, FE 0/2. Server notebook 17/17, touched 61/61, FE 6/6, lint
  clean, scoped tsc clean, full tsc owed. Walk exact-final TEST
  desktop+fresh390 11/11 screenshots-pass2 PNG+WebP viewed; script
  assertion fixes named in handoff. Patches f4 96,305 B + f4-pass2
  26,464 B reverse-checked. Ready defects-only re-audit; F5 waits.
- Pass 3 (audit-2 defects 1–4): backend `fdbed57add` version suffix
  vocabulary, structural host/email/path link detection (TLD list
  removed), 558 all-index truth + other-table squat drop; screens
  `8f699f40f8` stale-empty questions/entries labelled. Fail-before
  server 0/3, FE 0/1. Server notebook 20/20, touched 64/64, FE 7/7,
  lint clean, scoped tsc clean, full tsc owed. Walk exact-final TEST
  desktop+fresh390 14/14 screenshots-pass3 PNG+WebP viewed; stale
  screenshot scroll fixes + fresh-account reruns named in handoff.
  Patches f4 102,690 B + f4-pass3 16,678 B reverse-checked. Ready
  defects-only re-audit; F5 waits.
- Pass 4 (audit-3 defect 1): backend `30dae695ee` any scheme://,
  drive X:/, ~/ ../ ./ paths, defanged/unicode-dot normalization;
  over-decline fixes e.g./U.S./ratio pending. Fail-before 20/21
  pristine stash log. Server notebook 21/21, touched 65/65, FE
  7/7, lint clean, scoped tsc clean, full tsc owed. Walk
  exact-final TEST desktop+fresh390 13/13 screenshots-pass4
  PNG+WebP phone viewed. Patches f4 104,979 B + f4-pass4 5,128 B
  reverse-checked. Ready defects-only re-audit; F5 waits.
- Pass 5 (audit-4 defects 1–2): backend `4d936a6a90` scheme-colon,
  word dot/at + middle/bullet-dot normalization, underscore host,
  bracket IPv6, hex/decimal IPv4, ~user//segment/drive-relative/
  root-backslash/env-var path starts declined; title abbreviations
  Dr./Prof./St./Mr./Mrs./Ms. pending, time/ratio/colon-space pending,
  3.5kW/2.5kW ratio probe fix pinned. Fail-before pass5 pin 0/1.
  Server notebook 22/22, touched 66/66, FE 7/7, lint clean, scoped
  tsc clean, full tsc owed. Walk exact-final TEST desktop+fresh390
  14/14 screenshots-pass5 PNG+WebP viewed. Patches f4 110,683 B +
  f4-pass5 9,644 B reverse-checked. Ready defects-only re-audit;
  F5 waits verdict. Money off, local held.
- Pass 6 (audit-5 defect 1): backend `5ced604d34` NFKC + bounded
  percent-decode + overlong/unicode slash + semicolon/collapsed dot
  traversal + $(HOME) env start declined; bare IPv6 and octal/
  hex-dotted/short numeric IPv4 declined by radix parse, unit/
  version beside token keeps measurement pending. Fail-before
  pass6 pin 0/1. Server notebook 23/23, touched 67/67, FE 7/7,
  lint clean, scoped tsc clean, full tsc owed. Walk exact-final
  TEST desktop+fresh390 17/17 screenshots-pass6 PNG+WebP viewed.
  Patches f4 116,750 B + f4-pass6 9,450 B reverse-checked. Ready
  defects-only re-audit; F5 waits verdict. Money off, local held.
- Pass 7 (audit-6 defects 1–2): backend `53a8418599` Cf stripped
  in link normalizer only (invisible host/traversal declined),
  spaced `$( HOME )` env declined; numeric unit/version exception
  all forms (version 1.2.3.4, 10.0.0.5 degrees pending), dotted
  DMY/MDY dates pending, two-label decimal pending unless
  loopback/radix (127.1, 0x7f.1 decline; 192.168.1, octal/hex
  decline). Fail-before pass7 pin 0/1. Server notebook 24/24,
  touched 68/68, FE 7/7, lint clean, scoped tsc clean, full tsc
  owed. Walk exact-final TEST desktop+fresh390 15/15
  screenshots-pass7 PNG+WebP viewed. Patches f4 120,091 B +
  f4-pass7 9,127 B reverse-checked. Ready defects-only re-audit;
  F5 waits verdict. Money off, local held.
- Pass 8 (audit-7 defects 1–3): backend `d3ec2b91c3` Mn
  invisibles (variation selectors U+FE00–FE0F/U+E0100–E01EF +
  U+034F) stripped in link normalizer only, host shapes declined,
  café/emoji-VS16 pending, stored text byte-identical; multi-token
  `$(echo HOME)/secret` cmd-subst declined, `$(heat)` prose
  pending; version exception allows `version:`/`version =`
  separators pending, bare quad + quad-port keep declining.
  Fail-before pass8 pin 0/1. Server notebook 25/25, touched
  69/69, FE 7/7, lint clean, scoped tsc clean, full tsc owed.
  Walk exact-final TEST desktop+fresh390 13/13
  screenshots-pass8 PNG+WebP viewed. Patches f4 122,405 B +
  f4-pass8 6,336 B reverse-checked. Ready defects-only re-audit;
  F5 waits verdict. Money off, local held.
- Pass 9 (audit-8 defect): backend `1a167c82d9` cmd-subst grammar
  balanced-paren structural (quotes/escapes honoured): nested
  `$(echo $(HOME))/secret`, arithmetic `$((HOME))/secret`,
  triple-nested, quoted-paren, 90-char body (no length bound)
  declined; glued prefixes `x$(echo HOME)/`, `x$HOME/`,
  `x${HOME}/`, `x%HOME%/` declined; prose guards
  `$(heat + load) / runtime`, `$(heat) change`,
  `(heat + load) / runtime`, `$(load) / (runtime)` pending.
  Fail-before pass9 pin 0/1. Server notebook 26/26, touched
  70/70, FE 7/7, lint clean, scoped tsc clean, full tsc owed.
  Walk exact-final TEST desktop+fresh390 13/13
  screenshots-pass9 PNG+WebP viewed. Patches f4 125,222 B +
  f4-pass9 5,068 B reverse-checked. Ready defects-only re-audit;
  F5 waits verdict. Money off, local held.
- Pass 10 (audit-9 defect): backend `a2f76a1281` env grammar
  structural: glued suffix segment between env token and slash
  (`$HOME-suffix/`, `${HOME}suffix/`, `$(echo HOME)-suffix/`,
  `%HOME%suffix\`) declined, `$heat-load/runtime` with it;
  process substitution `<(…)/` `>(…)/` balanced like `$(…)`;
  special/positional `$9/` `$$/` `$?/` `$-/` declined, digit
  parameter before per-unit segment stays price (`$5/unit`,
  `$10-20/unit` pending); expansion operators `${!HOME}/`
  `${HOME^^}/` `${HOME/foo/bar}/` and ANSI-C `$'HOME'/` declined;
  unbalanced quote `$(echo don't)/` quote-blind fallback scan.
  Prose `$(heat) change`, `<(heat) change`, `$HOME-suffix change`
  pending. Fail-before pass10 pin 0/1. Server notebook 27/27,
  touched 71/71, FE 7/7, lint clean, scoped tsc clean, full tsc
  owed. Walk exact-final TEST desktop+fresh390 14/14
  screenshots-pass10 PNG+WebP viewed. Patches f4 131,022 B +
  f4-pass10 8,923 B reverse-checked. Ready defects-only re-audit;
  F5 waits verdict. Money off, local held.
- Pass 11 (audit-10 defects 1–3): backend `6ca4b66377` suffix
  separator charset completed (`+ ~ # = ; ,` beside `. _ -`) after
  every env token kind (`$HOME+suffix/`, `${HOME}~suffix/`,
  `$(echo HOME)+suffix/`, `%HOME%+suffix\`, `<(cat)+suffix/`,
  `$'HOME'+suffix/`, `$*+suffix/`, `$9+suffix/`) declined; tilde
  dir-stack `~+/` `~+1/` `~+suffix/` declined, `x~y/z` prose;
  price per-unit exception bounded to exactly one segment
  (`$5/unit/secret`, `$10-20/unit/secret`, `$5/unit/x/y` decline;
  `$5/unit`, `$5/unit-change`, `a+b/c`, `$(heat) change` pending).
  Fail-before pass11 pin 0/1. Server notebook 28/28, touched
  72/72, FE 7/7, lint clean, scoped tsc clean, full tsc owed.
  Walk exact-final TEST desktop+fresh390 15/15
  screenshots-pass11 PNG+WebP viewed. Patches f4 133,726 B +
  f4-pass11 7,113 B reverse-checked. Ready defects-only re-audit;
  F5 waits verdict. Money off, local held.
- Pass 12 (audit-11 defect): backend `56762fc6f0` glued suffix
  structural — any non-space, non-slash run between env/tilde/
  price token and a directly following slash, separator list
  removed (`$HOME!suffix/`, `${HOME}?suffix/`,
  `$(echo HOME)!suffix/`, `%HOME%!suffix\`, `<(cat)!suffix/`,
  `$'HOME'!suffix/`, `$*!suffix/`, `$9!suffix/`, `$-!suffix/`,
  `$HOME§suffix/` declined; tilde-stack `~+a+b/` `~+#suffix/`
  `~+a!b/` `~+a#b/` `~+a=b/` `~+a;b/` `~+a,b/` `~+a~b/`
  declined; price second segment `$5/unit!foo/` `$5/unit?foo/`
  `$5/unit%foo/` `$5/unit^foo/` `$5/unit&foo/` `$5/unit*foo/`
  `$5/unit(foo)/` `$5/unit[foo]/` `$5/unit|foo/` declined).
  Space breaks the run: `$HOME! change`, `a!b/c`, `x|y/z`,
  `$5/unit! change`, `$5/unit-change`, `x~y/z`,
  `$(heat) change`, `$-5/unit` pending. Fail-before pass12 pin
  0/1. Server notebook 29/29, touched 73/73, FE 7/7, lint
  clean, scoped tsc clean, full tsc owed. Walk exact-final TEST
  desktop+fresh390 16/16 screenshots-pass12 PNG+WebP viewed
  (distinct wording per decline; first same-words run returned
  normalized-duplicate row, rerun clean). Patches f4 138,591 B +
  f4-pass12 9,930 B reverse-checked. Ready defects-only
  re-audit; F5 waits verdict. Money off, local held.
- Pass 13 + CAP (Ramaj 2026-12-26 00:24 ET): link-filter loop
  capped, move to F5, no re-audit. Pass 13 already committed
  clean, head kept `e7fcb4fb58` on pass-12 `56762fc6f0`, diff
  2 +74/−7, cumulative 10 +2,459/−5, worktree clean, ports
  free. Encoded whitespace (%20/%09/%0a/%2520/%c2%a0) placeholder
  second normalizer pass + quoted glued segment declined every
  token kind; literal space breaks, encoded-space-no-slash and
  quoted-no-slash prose pending. Fail-before 0/1. Notebook
  30/30, touched 74/74, FE 7/7, lint/scoped clean, full tsc
  owed. Walk desktop 18/18; fresh-390 leg incomplete at cap
  stop, not rerun. F4 capped, NO generational auditor verdict;
  residual beyond audit-12 class + named seams = Claude final
  security. Patches f4 142,094 B + f4-pass13 6,691 B
  reverse-checked. F5 next. Money off, local held.
