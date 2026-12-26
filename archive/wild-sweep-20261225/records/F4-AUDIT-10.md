# F4 Lab notebook — independent re-audit 10 (Pass 10 defect + fresh)

**Verdict: trust it — small Pass 11, then F5. Not quite generational
yet; nothing HIGH, no private-claim leak, failed never refuted.**
Worktree clean at `a2f76a1281`, probes scratch only
(`f4-audit10-tmp/probe.mjs`, `probe2.mjs`), workspace TMPDIR, no
push/PR/merge/deploy/Tailscale/deletion.

## Reruns exact

- Server touched notebook + solver-research-cycle +
  conkay-nextgen-research-ledger + autonomy-proof-run +
  research-claims **71/71** single run (notebook 27/27 within basis).
- Frontend Notebook **7/7** (vitest). ESLint changed clean both
  sides (1 pre-existing ResearchDesk set-state warning, 0 errors).
  Scoped tsc clean (`f4/tsconfig.scoped.json`, reproduced);
  full tsc owed CI/memory as claimed.
- Pass-10 diff 2 files +123/−17 exact; cumulative F4 10 files
  +2,238/−5 exact (base F3 head `3a1feb5050`). `f4.patch`
  131,022 B sha256 `d4c06e9e…c1869`, `f4-pass10.patch` 8,923 B
  sha256 `39378002…678d`, both reverse-apply OK. Fail-before log
  matches pass10 pin 0/1, `$HOME-suffix/secret` pending on
  pass-9 code.
- Walk reconciles 14/14 (`f4/walk-pass10.out`): 7 declines
  (suffix-glued `$HOME`, suffix-glued `${HOME}`, process
  substitution, positional `$9`, expansion `${HOME^^}`, ANSI-C
  `$'HOME'`, unbalanced-quote `$(echo don't)`), prose
  `$5/unit` + `$10-20/unit` + `$(heat) change` + Dr. Smith
  pending, overflow 1440/390, phone suffix-glued declined +
  `$5/unit` pending, console 10×401 named. Screenshot
  `03-decline-pending-390.webp` viewed: `$5/unit` pending with
  not-promised copy, suffix decline reason visible, no clipping.
- Safe/certified/selling grep on pass-10 diff clean.

## Audit-9 defect closed, re-executed

Independent probe **99 pass / 6 fail**; every fail is the Pass-11
defect below (probe2 scopes it further).

- **Suffix/process/special/expansion/ANSI/unbalanced closed:**
  audit-9 forms (`$HOME-suffix/`, `${HOME}suffix/`,
  `${HOME}.txt/`, `$(echo HOME)suffix/`, `$(echo HOME)-suffix/`,
  `%HOME%suffix\`, `x$HOME-suffix/`, `<(echo HOME)/`, `>(cat)/`,
  `$9/` `$0/` `$*/` `$$/` `$?/` `$!/` `$-/`, `${!HOME}/`,
  `${#HOME}/`, `${HOME^^}/`, `${HOME/foo/bar}/`, `$'HOME'/`,
  `$(echo don't)/`) all declined. New addresses declined:
  underscore/dot suffixes, nested/suffix/unbalanced process
  substitution, special-parameter suffix/backslash forms,
  braced positional/special (`${10}/` `${@}/` `${*}/` `${?}/`
  `${$}/` `${!}/` `${-}/` `${#}/`), expansion operators
  (`,` `,,` `^` `@Q` `:1` `:1:2` `#pat` `%pat` `:-default`
  `:=x` `:+x` `:?err` `[@]` `[0]`), ANSI-C/locale suffix and
  glued forms, fullwidth/percent-encoded/Cf suffix forms,
  `${HOME^^}suffix/`.
- **Price/prose guards held:** `$5/unit`, `$10-20/unit`,
  `$5/hour`, `$9/unit`, `$0/unit`, `$5.50/unit`, `$5/kWh`,
  `$5/day`, `$(heat) change`, `$(heat + load) / runtime`,
  `<(heat) change`, `$HOME-suffix change`, `${HOME}suffix
  change`, `$(don't) change`, Dr. Smith, `$5 - $10/unit`,
  `heat/load`, `12:30`, version-colon, café pending.
- **Fresh sample holds.** Private plant absent list deep scan,
  get refused; counts total 3 = supported 1 + couldnt 2
  (failed + corrupt-status unknown), refuted 0, no SECRET in list
  incl. version-suffix corrupt row; check-myself throwing run →
  couldnt, claim count untouched; ask-first
  notebook-suggest/check classified, notebook-list null.
  Migration 558 index name squatted on another table: has=false,
  ensure repairs has=true, second ensure idempotent. Panel
  stale/loading/Showing-X-of-Y code verified.

## Pass-11 defect (small, executed)

**Env-start grammar still has plain-shape addresses pending** —
same class as audit-9, new forms (probe2):

1. Suffix separator charset incomplete: `+` `~` `#` `=` `;` `,`
   between env token and slash pending after every token kind —
   `$HOME+suffix/secret`, `$HOME~suffix/secret`,
   `$HOME#suffix/secret`, `$HOME=suffix/secret`,
   `$HOME;suffix/secret`, `$HOME,suffix/secret`,
   `${HOME}+suffix/secret`, `${HOME}~suffix/secret`,
   `$(echo HOME)+suffix/secret`, `%HOME%+suffix\secret`,
   `<(cat)+suffix/secret`, `$'HOME'+suffix/secret` (`@` and `:`
   separators decline via other grammar).
2. Tilde dir-stack pending: `~+/secret`, `~+1/secret`,
   `~+suffix/secret` (`~-` and `~-1` decline).
3. Price per-unit exception unbounded depth: `$5/unit/secret`,
   `$9/unit/secret`, `$10-20/unit/secret`, `$5/hour/secret`,
   `$5.50/unit/secret`, `$5/kWh/secret`, `$5/unit/x/y` pending —
   the exception swallows the whole path. It should cover
   exactly one per-unit segment; a further `/segment` declines.

Fix structurally in the env-start grammar (suffix separator
charset, `~+` dir-stack form, price exception bounded to one
segment); pin declines fail-before/pass-after with prose guards
staying pending — `$5/unit`, `$5/unit-change`, `$10-20/unit`,
`a+b/c`, `x~y/z` and `$(heat) change` must not newly decline.

## Trivial/seams named, not looped

Backtick env (`` `echo HOME`/secret `` pending) is the seam
named in audits 5–9, not re-looped; two-label private forms
pending is the audit-6 decimal ruling; quadruple
percent-encoding (bounded decode named), `%u2215`, unicode
separator word/word, letter folds ø/đ/ł/þ, ZWJ grapheme
counting; Kay unwalked brains offline; live cycle/real DTU
seeded TEST; real-engine check unproven here mocked pins; full
tsc CI; signed-in reading named choice; planted-DTU
store-existence Claude seam.

Pass 11 = defect above only, walk suffix-separator/tilde-stack/
price-depth declines + prose pending desktop + fresh 390,
defects-only re-audit. Generational verdict starts F5.
