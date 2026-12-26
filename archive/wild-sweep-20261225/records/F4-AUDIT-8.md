# F4 Lab notebook — independent re-audit 8 (Pass 8 defects + fresh)

**Verdict: trust it — small Pass 9, then F5. Not quite generational
yet; nothing HIGH, no private-claim leak, failed never refuted.**
Worktree clean at `d3ec2b91c3`, probes scratch only
(`f4-audit8-tmp/probe.mjs`, `probe2.mjs`), workspace TMPDIR, no
push/PR/merge/deploy/Tailscale/deletion.

## Reruns exact

- Server touched notebook + solver-research-cycle +
  nextgen-research-ledger + autonomy-proof-run + research-claims
  **69/69** single run (notebook 25/25 within basis).
- Frontend Notebook **7/7** (vitest). ESLint changed clean both
  sides (server pass-8 files; frontend cumulative Notebook.tsx +
  test). Scoped tsc not independently reproduced here — the
  alias-free invocation cannot resolve `@/lib/...`; full tsc owed
  CI/memory as claimed.
- Pass-8 diff 2 files +56/−9 exact; cumulative F4 10 files
  +2,060/−5 exact (base F3 head `3a1feb5050`). `f4.patch`
  122,405 B sha256 `0b90652e…fc4e81`, `f4-pass8.patch` 6,336 B
  sha256 `c695f783…a47db`, both reverse-apply OK. Fail-before log
  matches pass8 pin 0/1, `secret\ufe0f.technology` pending on
  pass-7 code.
- Walk reconciles 13/13 (`f4/walk-pass8.out`): 6 declines (Mn
  host ×3, cmd-subst ×2, bare quad), version-colon + version-equal
  + café + Dr. Smith pending, overflow 1440/390, phone Mn host
  declined + version-colon pending, console 10×401 named.
  Screenshot `03-decline-pending-390.webp` viewed: version-colon
  pending with not-promised copy, Mn-host decline reason visible,
  no clipping.
- Safe/certified/selling grep on pass-8 diff clean.

## Audit-7 defects closed, re-executed

Independent probe **53 pass / 3 fail**; every fail is the Pass-9
defect below (probe2 scopes it further).

- **Defect 1 closed:** audit-7 two (`secret\ufe0f.technology`,
  `secret\u034f.technology`) plus `secret.\ufe0ftechnology` and
  astral-VS hosts (U+E0100, U+E01EF) declined, suite + walk +
  probe. New addresses declined: Mn inside scheme
  (`java\ufe0fscript:`), Mn traversal (`..\ufe0f/secret/file`),
  Mn env (`$(echo\ufe0f HOME)/`, `$HO\u034fME/`), Mn email host,
  Mn numeric (`127\ufe0f.1`). Legit combining prose pending:
  decomposed café, emoji+VS16, Devanagari nukta, ZWJ family;
  stored question byte-identical incl. the Mn characters —
  stripping is normalizer-only as claimed.
- **Defect 2 mostly closed:** `$(echo HOME)/secret`,
  `$(printf %s HOME)/secret`, backslash form, `$(cat
  /etc/passwd)/secret`, quoted-arg and quoted/paren-wrapped forms
  declined. Prose guards held: `$(heat + load) / runtime`,
  `$(heat) change`, `(heat + load) / runtime`,
  `$(load) / (runtime)` pending. Remaining addresses are the
  Pass-9 defect.
- **Defect 3 closed:** `the version: 1.2.3.4`,
  `version = 1.2.3.4`, `Version: 127.1`, double-spaced
  `version  =  1.2.3.4`, tab after colon, space before colon,
  `version: 3.1.2`, `Version = 127.1` pending; bare quad,
  quad-with-port, and `version: 10.0.0.5:8080` keep declining.
- **Legit set held:** Dr. Smith, colon-space, 12:30, 3:2,
  degrees, e.g. pending.
- **Fresh sample holds.** Private plant absent list deep scan,
  get refused; counts total 3 = supported 1 + couldnt 2
  (failed + corrupt-status unknown), refuted 0, no SECRET in
  list incl. version-suffix corrupt row; check-myself throwing
  run → couldnt, claim count untouched; ask-first
  notebook-suggest/check classified, notebook-list null.
  Migration 558 index name squatted on another table: has=false,
  ensure repairs has=true, second ensure idempotent. Panel
  stale/loading/Showing-X-of-Y code verified.

## Pass-9 defect (small, executed)

**Command-substitution grammar still has plain-shape addresses
pending** — same class as audit-7 defect 2, new forms:

1. Nested substitution `$(echo $(HOME))/secret` and arithmetic
   `$((HOME))/secret` pending — the `[^)]{1,80}` body stops at
   the first `)`, so the slash never follows the matched close.
2. Glued prefix `x$(echo HOME)/secret` pending, and the same
   separator requirement leaves `x$HOME/secret` and
   `x${HOME}/secret` pending while their spaced forms decline.
3. The 80-char body bound: `$(echo <90 chars>)/secret` pending
   (70/75-char bodies decline). A long plain command is still a
   plain paste shape; the bound is builder-chosen, not a named
   seam in the prompt.

Fix structurally in the env-start grammar (balanced/nested
parens or equivalent, glued-prefix forms, no length cliff below
the 280-char question cap); pin declines fail-before/pass-after
with the prose guards above staying pending — note
`$(heat)/runtime` and `cost $(5 + 3)/unit` already decline as
path-like, so no new over-decline class is introduced there.

## Trivial/seams named, not looped

Backtick env (`` `echo HOME`/secret `` pending) is the seam
named in audits 5–7, not re-looped; two-label private forms
pending is the audit-6 decimal ruling; quadruple
percent-encoding (bounded decode named), `%u2215`, unicode
separator word/word, letter folds ø/đ/ł/þ, ZWJ grapheme
counting; Kay unwalked brains offline; live cycle/real DTU
seeded TEST; real-engine check unproven here mocked pins; full
tsc CI; signed-in reading named choice; planted-DTU
store-existence Claude seam.

Pass 9 = defect above only, walk nested/glued/long cmd-subst
declines + prose pending desktop + fresh 390, defects-only
re-audit. Generational verdict starts F5.
