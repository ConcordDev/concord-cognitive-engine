# F4 Lab notebook — independent re-audit 11 (Pass 11 defects + fresh)

**Verdict: trust it — small Pass 12, then F5. Not quite generational
yet; nothing HIGH, no private-claim leak, failed never refuted.**
Worktree clean at `6ca4b66377`, probes scratch only
(`f4-audit11-tmp/probe.mjs`, `probe2.mjs`), workspace TMPDIR, no
push/PR/merge/deploy/Tailscale/deletion.

## Reruns exact

- Server touched notebook + solver-research-cycle +
  conkay-nextgen-research-ledger + autonomy-proof-run +
  research-claims **72/72** single run (notebook 28/28 within basis).
- Frontend Notebook **7/7** (vitest). ESLint changed clean both
  sides (1 pre-existing ResearchDesk set-state warning, 0 errors).
  Scoped tsc clean (`f4/tsconfig.scoped.json`, reproduced);
  full tsc owed CI/memory as claimed.
- Pass-11 diff 2 files +67/−12 exact; cumulative F4 10 files
  +2,293/−5 exact (base F3 head `3a1feb5050`). `f4.patch`
  133,726 B sha256 `9d63502c…fc201`, `f4-pass11.patch` 7,113 B
  sha256 `73350b8e…be36`, both reverse-apply OK. Fail-before log
  matches pass11 pin 0/1, `$HOME+suffix/secret` pending on
  pass-10 code.
- Walk reconciles 15/15 (`f4/walk-pass11.out`): 7 declines
  (suffix-separator `$HOME+`, `${HOME}~`, `$(echo HOME)+`,
  tilde-stack `~+suffix` + `~+1`, price-depth `$5/unit/secret` +
  `$10-20/unit/secret`), prose `$5/unit` + `$5/unit-change` +
  `a+b/c` + `x~y/z` + `$(heat) change` pending, overflow
  1440/390, phone `~+/secret` declined + `$5/unit-change`
  pending, console 10×401 named. Screenshot
  `03-decline-pending-390.webp` viewed: tilde-stack decline
  reason + unit-change pending visible, no clipping.
- Safe/certified/selling grep on pass-11 diff clean.

## Audit-10 defects closed, re-executed

Independent probe **99 pass / 15 fail**; every fail is the Pass-12
defect below (probe2 scopes it further).

- **Suffix separators closed:** audit-10 forms (`$HOME+suffix/`,
  `$HOME~suffix/`, `$HOME#suffix/`, `$HOME=suffix/`,
  `$HOME;suffix/`, `$HOME,suffix/`, `${HOME}+suffix/`,
  `${HOME}~suffix/`, `$(echo HOME)+suffix/`, `%HOME%+suffix\`,
  `<(cat)+suffix/`, `$'HOME'+suffix/`, `$*+suffix/`,
  `$9+suffix/`) all declined. New addresses declined: separator
  combos (`++`, `+~#=;,`), separator-only suffix (`$HOME+/`,
  `$HOME~/`, `$HOME;/`, `$HOME,/`, `$HOME=/`, `$HOME#/`),
  `${HOME}#=;/`, `$(echo HOME)~#suffix/`, `>(cat),suffix/`,
  `$"HOME"+suffix/`, `$9#suffix/`, `$*#suffix/`, `$?~suffix/`,
  `$-#suffix/`, `$-+suffix/`, glued `x$HOME+suffix/`, backslash
  forms.
- **Tilde dir-stack closed:** `~+/`, `~+1/`, `~+suffix/` declined
  beside `~+0/`, `~+12/`, `~+a/`, `~-a/`, `~+a-b/`, `~+a_b/`,
  `(~+/secret)`, `~+suffix\`, `~-suffix/`, `~+a.b/` (dotted-host
  grammar). `x~y/z` prose pending — tilde must open the token.
- **Price depth bounded:** `$5/unit/secret`, `$9/unit/secret`,
  `$10-20/unit/secret`, `$5/hour/secret`, `$5.50/unit/secret`,
  `$5/kWh/secret`, `$5/unit/x/y` declined beside backslash,
  double-slash, `units`, and `- _ + ~ # = ; ,` joined second
  segments (`$5/unit-foo/secret` … `$5/unit,foo/secret`),
  `$5,000/unit/secret`, `$5/unit-change/secret`, `$0/unit/secret`,
  `$5/day/secret`.
- **Prose guards held:** `$5/unit`, `$5/unit-change`,
  `$10-20/unit`, `a+b/c`, `x~y/z`, `$(heat) change`,
  `$HOME+suffix change`, `$5/unit, heat/load`, `a#b/c`, `x=y/z`,
  `p;q/r`, `m,n/o`, `$5,000/unit`, `$-5/unit`, `$5/unit+change`,
  Dr. Smith, `heat/load` at `12:30`, version-colon pending.
- **Fresh sample holds.** Private plant absent list deep scan,
  get refused; counts total 3 = supported 1 + couldnt 2
  (failed + corrupt-status unknown), refuted 0, no SECRET in list
  incl. version-suffix corrupt row; check-myself throwing run →
  couldnt, claim count untouched; ask-first
  notebook-suggest/check classified, notebook-list null.
  Migration 558 index name squatted on another table: has=false,
  ensure repairs has=true, second ensure idempotent. Panel
  stale/loading/Showing-X-of-Y code verified.

## Pass-12 defect (small, executed)

**Suffix separator charset is still a list, and the list is still
incomplete** — same class as audits 9–10, remaining punctuation
addresses pending (probe + probe2):

1. Env-token suffix separators `! ? % ^ & * ( ) [ ] | < > ' " \``
   pending after every token kind — `$HOME!suffix/secret`,
   `$HOME?suffix/secret`, `$HOME%suffix/secret`,
   `$HOME^suffix/secret`, `$HOME&suffix/secret`,
   `$HOME*suffix/secret`, `$HOME(suffix)/secret`,
   `$HOME[suffix]/secret`, `$HOME|suffix/secret`,
   `$HOME<suffix/secret`, `$HOME>suffix/secret`,
   `$HOME'suffix'/secret`, `$HOME"suffix"/secret`,
   `` $HOME`suffix`/secret ``, `${HOME}!suffix/secret`,
   `${HOME}?suffix/secret`, `$(echo HOME)!suffix/secret`,
   `%HOME%!suffix\secret`, `<(cat)!suffix/secret`,
   `$'HOME'!suffix/secret`, `$*!suffix/secret`,
   `$9!suffix/secret` (`:` `@` `$` `\` separators already decline
   via other grammar).
2. Tilde-stack segment separators pending: `~+a+b/secret`,
   `~+#suffix/secret`, `~+a!b/secret`, `~+a#b/secret`,
   `~+a=b/secret`, `~+a;b/secret`, `~+a,b/secret`,
   `~+a~b/secret` — the dir-stack segment charset is narrower
   than the env suffix charset Pass 11 just widened.
3. Price second-segment separators pending: `$5/unit!foo/secret`,
   `$5/unit?foo/secret`, `$5/unit%foo/secret`,
   `$5/unit^foo/secret`, `$5/unit&foo/secret`,
   `$5/unit*foo/secret`, `$5/unit(foo)/secret`,
   `$5/unit[foo]/secret`, `$5/unit|foo/secret` — the depth guard
   only sees a further segment when the joiner is in the current
   suffix list.

Fix structurally, not by extending the list again: the glued
suffix between an env/tilde/price token and the slash is any
non-space, non-slash run (space still breaks it, so
`$HOME+suffix change`, `$5/unit, heat/load` and `$(heat) change`
stay prose; slash still must follow the run directly). Pin
declines fail-before/pass-after with prose guards staying
pending — `$HOME! change`, `a!b/c`, `x|y/z`, `$5/unit! change`,
`$5/unit-change`, `x~y/z` and `$(heat) change` must not newly
decline.

## Trivial/seams named, not looped

Backtick env (`` `echo HOME`/secret `` pending) is the seam
named in audits 5–10, not re-looped; two-label private forms
pending is the audit-6 decimal ruling; quadruple
percent-encoding (bounded decode named), `%u2215`, unicode
separator word/word, letter folds ø/đ/ł/þ, ZWJ grapheme
counting; Kay unwalked brains offline; live cycle/real DTU
seeded TEST; real-engine check unproven here mocked pins; full
tsc CI; signed-in reading named choice; planted-DTU
store-existence Claude seam.

Pass 12 = defect above only, walk remaining-separator declines +
prose pending desktop + fresh 390, defects-only re-audit.
Generational verdict starts F5.
