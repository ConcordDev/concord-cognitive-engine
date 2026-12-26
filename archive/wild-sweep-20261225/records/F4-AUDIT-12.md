# F4 Lab notebook — independent re-audit 12 (Pass 12 defect + fresh)

**Verdict: trust it — small Pass 13, then F5. Not quite generational
yet; nothing HIGH, no private-claim leak, failed never refuted.**
Worktree clean at `56762fc6f0`, probes scratch only
(`f4-audit12-tmp/probe.mjs`, `probe2.mjs`), workspace TMPDIR, no
push/PR/merge/deploy/Tailscale/deletion.

## Reruns exact

- Server touched notebook + solver-research-cycle +
  conkay-nextgen-research-ledger + autonomy-proof-run +
  research-claims **73/73** single run; notebook alone **29/29**.
- Frontend Notebook **7/7** (vitest). ESLint changed clean both
  sides (1 pre-existing ResearchDesk set-state warning, 0 errors).
  Scoped tsc clean (`f4/tsconfig.scoped.json`, reproduced);
  full tsc owed CI/memory as claimed.
- Pass-12 diff 2 files +115/−16 exact; cumulative F4 10 files
  +2,392/−5 exact (base F3 head `3a1feb5050`). `f4.patch`
  138,591 B sha256 `9a33ff1b…5a10`, `f4-pass12.patch` 9,930 B
  sha256 `1de0c91e…4dd`, both reverse-apply OK. Fail-before log
  matches pass12 pin 0/1, `$HOME!suffix/secret` pending on
  pass-11 code.
- Walk reconciles 16/16 (`f4/walk-pass12.out`): 7 declines
  (`$HOME!suffix`, `${HOME}?suffix`, `$(echo HOME)!suffix`,
  `~+a!b`, `~+#suffix`, `$5/unit!foo`, `$5/unit|foo`), prose
  `$HOME! change` + `a!b/c` + `x|y/z` + `$5/unit! change` +
  `$5/unit-change` + `$(heat) change` pending, overflow
  1440/390, phone `$HOME!suffix` declined + `$5/unit! change`
  pending, console 10×401 named. Duplicate-rerun honesty in
  handoff matches: first run normalized-duplicate returned an
  earlier declined row, rerun distinct wording 16/16.
  Screenshot `03-decline-pending-390.webp` viewed: decline
  reason + unit-change pending visible, no clipping.
- Safe/certified/selling grep on pass-12 diff clean.

## Audit-11 defect closed, re-executed

Independent probe **106 pass / 8 fail**; probe2 scopes the
fails. The structural run holds everywhere audit 11 named:

- **Env suffix any run:** remaining punctuation
  `! ? % ^ & * ( ) [ ] | < > ' " \`` after bare, braced,
  cmd-subst, percent, process-subst, ANSI-C, special and
  positional tokens all declined, beside outside-list
  `§ ☃ 🔥 ¶ † • : @ $` joins, separator-only `$HOME!/`, and
  backslash `$HOME!suffix\secret`.
- **Tilde segment same run:** `~+a+b/`, `~+#suffix/`, `~+a!b/`,
  `~+a#b/`, `~+a=b/`, `~+a;b/`, `~+a,b/`, `~+a~b/`, `~+a§b/`,
  `~+a☃b/`, `~+§/`, `~+☃/`, `~+!/` declined.
- **Price second segment same run:** `$5/unit!foo/` …
  `$5/unit|foo/`, `$5/unit§foo/`, `$5/unit☃foo/`,
  `$5/unit¶foo/`, `$5/unit!/`, `$5/unit!foo\secret` declined.
- **Negative price with digit prices:** `$-5/unit` pending
  beside `$-5.50/unit`, `$-5,000/unit`, `$-10-20/unit`,
  `$-5/unit-change`, `$-5/hour`; `$-5/unit/secret`,
  `$-5/secret`, `$-5/unit!foo/secret`, `$-5/hour/secret`
  declined.
- **Prose guards held:** `$HOME! change`, `$HOME? change`,
  `$HOME+suffix change`, `a!b/c`, `x|y/z`, `$5/unit! change`,
  `$5/unit!foo change`, `$5/unit-change`,
  `$5/unit, heat/load`, `x~y/z`, `~+a!b change`,
  `$(heat) change`, Dr. Smith, version-colon, decimal,
  `heat/load` at `12:30`, `$HOME☃ change`, `§5.2` prose,
  `a☃b/c`, `$5/unit☃ change` pending.
- **Fresh sample holds.** Private plant absent list deep scan,
  get refused `not_found`; counts total 3 = supported 1 +
  couldnt 2 (failed + corrupt-status unknown), refuted 0, no
  SECRET in list incl. version-suffix corrupt row;
  check-myself throwing run → couldnt_test_now, claim count
  untouched, private check `not_found`; ask-first
  notebook-suggest/check classified, notebook-list/get null.
  Migration 558 index name squatted on another table:
  has=false, ensure repairs has=true, second ensure
  idempotent. Panel stale/loading/Showing-X-of-Y code
  verified.

## Pass-13 defect (small, executed)

**Whitespace created by normalization, or quoted, breaks the
glued run** — the run is any non-space run in the raw question,
but percent-decoding inserts a space the raw text never had,
and a quoted suffix segment may carry a space the grammar
does not see (probe + probe2):

1. Percent-encoded whitespace inside the run pending after
   every token kind — `$HOME%20suffix/secret`,
   `$HOME%09suffix/secret`, `$HOME%0asuffix/secret`,
   `${HOME}%20suffix/secret`,
   `$(echo HOME)%20suffix/secret`, `~+a%20b/secret`,
   `$5/unit%20foo/secret`, `$5/unit%09foo/secret`,
   double-encoded `$HOME%2520suffix/secret`, encoded NBSP
   `$HOME%c2%a0suffix/secret`. Encoded traversal and encoded
   host-dot already decline through the same decoder; encoded
   whitespace is the remaining normalization address.
   (`$HOME%20/secret` already declines via the absolute-path
   grammar after decode.)
2. Quoted suffix segment with a space pending —
   `$HOME"a b"/secret`, `$HOME'a b'/secret`,
   `$HOME"a b"c/secret`, `~+"a b"/secret`,
   `$5/unit"a b"/secret`. Quote-aware parsing already exists
   for `$(…)` bodies and `$'HOME'` tokens; the glued suffix
   does not take a quoted segment.

Fix structurally: percent-decoded whitespace must not create a
prose break (decode whitespace bytes to a non-space placeholder
in the link normalizer, or equivalent), and the glued run may
contain a quoted segment. Pin declines fail-before/pass-after
with prose guards staying pending — literal space still breaks
(`$HOME suffix/secret`, `$HOME! change`), and
`$5/unit%20 change`, `$HOME%20 change`, `50%20 of load` must
not newly decline (no slash follows the run).

Literal unicode spaces (NBSP, em/narrow/figure space) inside
the run pending is **not** looped: a literal space-class
character breaking the run is the prose rule as decided in
audit 11, consistent with plain space and tab.

## Trivial/seams named, not looped

Literal unicode-space run breaks (above); backtick env
(`` `echo HOME`/secret `` pending) seam named audits 5–11;
two-label private forms pending is the audit-6 decimal ruling;
quadruple percent-encoding (bounded decode named), `%u2215`,
unicode separator word/word, letter folds ø/đ/ł/þ, ZWJ
grapheme counting; Kay unwalked brains offline; live
cycle/real DTU seeded TEST; real-engine check unproven here
mocked pins; full tsc CI; signed-in reading named choice;
planted-DTU store-existence Claude seam.

Pass 13 = defect above only, walk encoded-whitespace +
quoted-suffix declines and prose pending desktop + fresh 390,
defects-only re-audit. Generational verdict starts F5.
