# Redesign archive — 54 products (2026-12-24)

One archive branch (`redesign/all-lenses-archive-20261224`) carrying every
completed lens redesign as a patch + handoff, for Claude to split into one
branch / one PR per product. **Do not merge this archive branch itself.**
Nothing under `archive/redesign-20261224/` is product code; it is transport.

## Contents

- `TABLE.json` / `TABLE.md` — per product: lens, identity, base main SHA,
  lens head SHA, local `redesign/<slug>` head SHA, patch path + sha256,
  handoff path, exact files changed, overlap-with-current-main warning,
  already-pushed flag.
- `<slug>/<slug>.patch` — combined `git diff` from that lens's base main to
  its local `redesign/<slug>` head (lens commit + handoff commit). Text
  only, no binary. Applying it to its base reproduces the branch tree for
  every changed file (verified programmatically for all 54 before push;
  each patch also passed `git apply --check` against its own base).
- `<slug>/<slug>-handoff.md` — copy of `docs/lens-handoffs/<slug>-handoff.md`
  from that branch, readable without applying the patch. The patch also
  contains the same handoff at `docs/lens-handoffs/<slug>-handoff.md`, so a
  split branch carries it in-tree.
- `split-archive.sh` — reviewed helper (see below).

Scope: the 50-lens overnight queue (complete 50/50, Restaurant → Mind of
Concord) plus 4 pre-queue held builds (Inheritance, Daily, Productivity,
Fitness) = **54 products**.

**Restaurant is already pushed** as `redesign/restaurant` (verified on
GitHub before this archive). It is included here for completeness, marked
`already_pushed` in the table; the split script will skip it because the
branch exists. Note the pushed Restaurant handoff predates the
snapshot-overwrite warning sentence; the archive copy is the current one.

## How Claude splits it

Cadence (Ramaj / Claude, 2026-12-23): one app per PR, only 3–4 redesign
PRs open at a time, next when one merges; wait for new Home where
applicable; app's own files only — no shared menu / top bar / Home edits
(manifest/shared hooks only if unavoidable and named in the PR); no
made-up data or dead buttons; unbuilt items listed in the PR; existing
features/links/saved items kept working; buying/selling/payouts off; a
new font must be added to `concord-frontend/tests/setup.ts`; include the
approved concept picture in the PR (from the approved-looks package / Mac
zip named in each handoff — binaries are not in this archive).

Per product:

1. Branch `redesign/<slug>` from **latest main** (rebase rule: start from
   current main every time; if main moved since the table's base, the
   patch applies onto newer main — see overlap warning below).
2. `git apply --3way archive/redesign-20261224/<slug>/<slug>.patch`
   (or run `bash split-archive.sh <slug>` from a clean checkout of this
   archive branch's tree — it does exactly this, refuses a dirty tree,
   skips existing branches, logs success/conflict per slug).
3. Resolve conflicts preserving **main's newer work** where it does not
   conflict with redesign intent (overlap files are flagged per slug in
   `TABLE.json`); never snapshot-revert a main file.
4. Commit naming lens + handoff; open the PR from the handoff's draft
   title/body outline; attach the concept picture; list unbuilt/held
   items (manifest label/tier/icon, fonts, Home entry, deletions owed)
   from the handoff.
5. Rerun affected server/frontend tests and the lens walk on the rebased
   branch before asking Ramaj to merge.

`split-archive.sh --list` prints the 54 slugs; `--dry-run [slug...]`
prints what would happen without touching git state. With no slug
arguments it processes all 54 in table order and continues past
conflicts, logging each. It never force-pushes, never overwrites an
existing branch, and does not push or open PRs — pushing each split
branch and opening PRs stays Claude's step, in cadence.

## Overlap warning (snapshot/rebase)

Each patch was cut against the base main in the table. Twelve products
touch files that main also changed after that base (flagged in
`TABLE.json` / `TABLE.md`): Language, Docs, Forecast, Creator, Voice,
Game Design, Agents, Analytics, Database, Eco, Daily, Productivity.
On those, a clean apply is not guaranteed and a careless resolve can
revert main's newer work — check each flagged file against current main
and preserve main's changes alongside the redesign. Recheck overlap if
main has moved past the archive base (`8b5226fda4…`) before splitting.

## Honesty / readiness

- Money off everywhere: buying/selling/payouts stay off; money-adjacent
  surfaces are record/function only.
- No fake/stubbed data: real records/calculations only, illustrative
  labelled, honest empty states, TEST data identified, derived data
  traceable, missing data never invented. Each handoff names its lens's
  specific rules, unsurfaced substrate, and known gaps.
- Every lens is **Not ready** until Ramaj merges/deploys and an
  independent live second walk passes (desktop + fresh-load 390px).
  Proof recorded in each handoff is local exact-final walk + tests, not
  live proof.
- Patches and handoffs were grep-scanned for secrets / TEST credentials /
  private data before push; no hits requiring removal (scan patterns and
  result recorded in the overnight queue log). Operator setup, where
  owed, is named by env var name only in handoffs, never values.
