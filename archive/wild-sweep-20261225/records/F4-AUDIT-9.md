# F4 Lab notebook — independent re-audit 9 (Pass 9 defect + fresh)

**Verdict: trust it — small Pass 10, then F5. Not quite generational
yet; nothing HIGH, no private-claim leak, failed never refuted.**
Worktree clean at `1a167c82d9`, probes scratch only
(`f4-audit9-tmp/probe.mjs`, `probe2.mjs`), workspace TMPDIR, no
push/PR/merge/deploy/Tailscale/deletion.

## Reruns exact

- Server touched notebook + solver-research-cycle +
  conkay-nextgen-research-ledger + autonomy-proof-run +
  research-claims **70/70** single run (notebook 26/26 within basis).
- Frontend Notebook **7/7** (vitest). ESLint changed clean both
  sides. Scoped tsc clean (`f4/tsconfig.scoped.json`, reproduced);
  full tsc owed CI/memory as claimed.
- Pass-9 diff 2 files +77/−5 exact; cumulative F4 10 files
  +2,132/−5 exact (base F3 head `3a1feb5050`). `f4.patch`
  125,222 B sha256 `405cea24…db741b`, `f4-pass9.patch` 5,068 B
  sha256 `5630d755…2f0f11`, both reverse-apply OK. Fail-before log
  matches pass9 pin 0/1, `$(echo $(HOME))/secret` pending on
  pass-8 code.
- Walk reconciles 13/13 (`f4/walk-pass9.out`): 6 declines (nested,
  arithmetic, glued cmd-subst, glued `$HOME`, glued `${HOME}`,
  90-char body), prose ×3 + Dr. Smith pending, overflow 1440/390,
  phone nested declined + prose pending, console 10×401 named.
  Screenshot `03-decline-pending-390.webp` viewed: prose pending
  with not-promised copy, nested decline reason visible, no
  clipping.
- Safe/certified/selling grep on pass-9 diff clean.

## Audit-8 defect closed, re-executed

Independent probe **48 pass / 8 fail**; 2 fails are the known
accepted path-like declines (`$(heat + load)/runtime`,
`cost $(5 + 3)/unit` — audit-8 named, no new over-decline class),
6 fails are the Pass-10 defect below (probe2 scopes it further).

- **Nested/arithmetic/long closed:** audit-8 three
  (`$(echo $(HOME))/`, `$((HOME))/`, 90-char body) plus
  triple/quadruple nesting, `$(((HOME)))/`, quoted-paren
  (`$(echo ")")/`, `$(echo ')')/`), escaped quote/paren,
  `$(echo ${HOME})/`, arithmetic-with-nested-subst,
  quoted nested subst, 200-char body — all declined.
- **Glued closed:** `x$(echo HOME)/`, `x$HOME/`, `x${HOME}/`,
  `x%HOME%/`, backslash forms, `xx${HOME}/` declined. New
  addresses declined: fullwidth `$`/close-paren (NFKC),
  percent-encoded `%24HOME%2f`, `${HOME:-/tmp}/` and
  `${HOME:-/}/` (the absolute segment inside meets path grammar).
- **Prose guards held:** `$(heat + load) / runtime`,
  `$(heat) change`, `(heat + load) / runtime`,
  `$(load) / (runtime)`, `x$(heat) change`, Dr. Smith,
  version-colon, café combining, `$5/unit`, `heat/load`, `12:30`
  pending.
- **Fresh sample holds.** Private plant absent list deep scan,
  get refused; counts total 3 = supported 1 + couldnt 2
  (failed + corrupt-status unknown), refuted 0, no SECRET in list
  incl. version-suffix corrupt row; check-myself throwing run →
  couldnt, claim count untouched; ask-first
  notebook-suggest/check classified, notebook-list null.
  Migration 558 index name squatted on another table: has=false,
  ensure repairs has=true, second ensure idempotent. Panel
  stale/loading/Showing-X-of-Y code verified.

## Pass-10 defect (small, executed)

**Env-start grammar still has plain-shape addresses pending** —
same class as audit-8, new forms. The slash must follow the env
token *immediately*, and only `$NAME` / `${NAME}` / `%NAME%` /
`$(…)` tokens are recognised:

1. Suffix-glued forms pending: `$HOME-suffix/secret`,
   `${HOME}suffix/secret`, `${HOME}.txt/secret`,
   `$(echo HOME)suffix/secret`, `$(echo HOME)-suffix/secret`,
   `%HOME%suffix\secret`, `x$HOME-suffix/secret` — while
   `$HOME.txt/secret` declines (dotted-host grammar catches it).
2. Process substitution pending: `<(echo HOME)/secret`,
   `>(cat)/secret`.
3. Special/positional parameters pending: `$9/`, `$0/`, `$*/`,
   `$$/`, `$?/`, `$!/`, `$-/` before `/secret` (`$@/secret`
   declines via email grammar, not env).
4. Parameter-expansion operators pending: `${!HOME}/`,
   `${#HOME}/`, `${HOME^^}/`, `${HOME/foo/bar}/` before `/secret`
   (only the `${HOME:-…}` default form declines, via the absolute
   segment inside). ANSI-C quoting `$'HOME'/secret` pending.
5. Unbalanced quote inside substitution pending:
   `$(echo don't)/secret` — the apostrophe opens a quote that
   never closes, so the balanced-paren scan never finds the close
   the slash follows.

Fix structurally in the env-start grammar (suffix segment between
env token and slash, `<(…)`/`>(…)` balanced like `$(…)`,
special-parameter and `${…}` operator forms, quote fallback);
pin declines fail-before/pass-after with prose guards staying
pending — `$5/unit`, `$10-20/unit` and `$(heat) change` must not
newly decline; note `$heat-load/runtime` pending today would
decline under a suffix rule, consistent with `$HOME/runtime` and
`$(heat)/runtime` already declining as path-like.

## Trivial/seams named, not looped

Backtick env (`` `echo HOME`/secret `` pending) is the seam
named in audits 5–8, not re-looped; two-label private forms
pending is the audit-6 decimal ruling; quadruple
percent-encoding (bounded decode named), `%u2215`, unicode
separator word/word, letter folds ø/đ/ł/þ, ZWJ grapheme
counting; Kay unwalked brains offline; live cycle/real DTU
seeded TEST; real-engine check unproven here mocked pins; full
tsc CI; signed-in reading named choice; planted-DTU
store-existence Claude seam.

Pass 10 = defect above only, walk suffix/process-subst/special
declines + prose pending desktop + fresh 390, defects-only
re-audit. Generational verdict starts F5.
