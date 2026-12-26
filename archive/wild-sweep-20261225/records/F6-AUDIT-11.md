# F6 independent re-audit 11 — Real physics in Concordia web (Pass 11)

**Verdict: trust it — small Pass 12 (migration shape only), then F7.
Not quite generational yet; nothing HIGH, no forgery, wind
reconciles, setting-off/cross-owner refused.**
Worktree clean at `6636d3f0bc`; probes scratch only
(`f6-audit11-tmp/probe.mjs`), workspace TMPDIR. No push/PR/merge/
deploy/Tailscale/deletion. Unity diff zero.

## Reruns exact

- Server touched **61/61** (world-physics incl. pass11 pin,
  phase2-actions, inhabit, client-config), frontend
  panel+family+overnight **38/38**, ESLint changed files clean;
  full-app tsc owed CI (no frontend files changed in pass 11).
- Cumulative diff 14 files +3,705/−52; pass11 diff 2 files
  +243/−12. `f6.patch` 225,465 B sha `7c7c8d64…15e86`,
  `f6-pass11.patch` 19,941 B sha `23506e7d…a5c`, both
  reverse-apply OK, diff-check clean, Unity name grep 0.
  Fail-before 0/1 log matches (escaped-quote other-table aside
  copy threw `no such table: …_squat560"café` on pass-10 code).
  Builder probe-pass11 rerun 18/0.
- Walk desktop 11 ASSERT PASS, fresh-390 separate process
  11/11, screenshots-pass11 viewed (desktop holds,
  "passed the checks we ran", 7,848 N stated, no clipping);
  walk master dump shows aside snapshots carrying unique
  arbiters and the escaped-quote other table preserved.
- Safe/certified/guaranteed grep over panel/lib/migration:
  clean (one comment "already safe" in migration only).

## Audit-10 defects closed, re-executed

Independent probe (`f6-audit11-tmp/probe.mjs`): **210 pass /
2 fail**, both fails the one Pass-12 address below.
- Escaped-quote other tables beyond the pin: schema forms
  `"main"."T""café"`, `` `main`.`T``café` ``, mixed
  `"main".`T``café`` / `` `main`."T""café" ``, other name
  `T"` / `` T` `` alone, other table `INDEXED BY` its own
  index (hint verbatim, echo reads other), WHEN EXISTS,
  UNION canonical+other (both legs aside), nested comma
  `((T a, other b))`, INSERT INTO other upsert, comment
  alias `FROM"T"/*x*/"café"` still rewrites, temp other
  table + temp trigger, single-quoted schema other
  `"main".'T''café'`, CASE-subquery other: converge
  has=true, snapshots stable, echo reads other-owner,
  canonical delta 0, canonical insert does not fire aside.
- Upsert arbiters beyond pin/probe: REPLACE and
  INSERT OR IGNORE aside (canonical untouched), DO UPDATE
  WHERE excluded, COLLATE NOCASE conflict target, DESC
  arbiter from extra unique index, escaped-quote unique
  index name, zero-gap `ON"T"` expression index, partial
  arbiter whose predicate literal is the canonical table
  name, quoted conflict target with comment gaps, two
  upserts (id + key) in one trigger, temp trigger
  expression arbiter, WITHOUT ROWID canonical, composite
  UNIQUE wrong-shape target: all fire aside, delta 0.
- Multi-extra in one ensure (expression unique index +
  upsert trigger + echo trigger): converges stable, upsert
  fires aside (arbiter survived the index's own detach),
  echo fires aside, canonical delta 0. (First probe draft
  echoed a duplicate lower(owner) and threw on the arbiter —
  faithful: canonical carried that unique index too;
  corrected to a distinct echo owner, green.)
- Corrupt dup-id table + upsert trigger: ensure converges,
  canonical rows preserved, aside fire throws exactly as
  the original threw on canonical (no arbiter either side),
  canonical delta 0.
- Weaker partial predicate (`WHERE idempotency_key<>''`)
  upsert: aside behaviour matches original canonical
  behaviour exactly, canonical untouched.
- Setting variants fresh: only exact `"1"` on
  (unset/empty/0/`" 1"`/`"1 "`/`"01"`/true/TRUE all off).
  Forgery/wind/owner suite pins green in the 61 rerun.

## Pass-12 defect, executed (migration 560 shape, remaining address)

Corrupt-shape only; 560 unlanded in-stack, hence small, not
material. Canonical is protected (converges, delta 0); the
preserved aside copy is tightened beyond canonical:

**Attempted canonical arbiters tighten preserved copies that
never needed them.** `addSnapshotArbiters` mirrors every
unique constraint canonical actually carries (faithful), but
also attempts the canonical arbiters (id; owner+idempotency_key
partial) when canonical did **not** carry them at detach.
A plain echo copy that fired on canonical then throws aside:

1. Key index dropped before ensure + echo trigger copying
   owner+idempotency_key: original fires on canonical
   (echo row lands, duplicate owner/key allowed); aside
   copy throws `UNIQUE constraint failed:
   …_squat560.owner_id, …_squat560.idempotency_key`.
2. Wrong-shape no-PK table (unique ids in data) + echo
   trigger copying id: original fires (duplicate id row
   lands); aside copy throws `UNIQUE constraint failed:
   …_squat560.id`.

Same root cause silently changes REPLACE / INSERT OR IGNORE
aside semantics when canonical lacked the arbiter. Fix
structurally: attempted (non-actual) arbiters only on the
snapshot whose detached object actually needs that arbiter
to fire — an `ON CONFLICT(id)` / `ON CONFLICT(owner_id,
idempotency_key)` target in the detached trigger — never on
plain echo/index snapshots. Actual canonical constraints
keep mirroring everywhere. Builder probe shape 5 (dropped
key index + key upsert fires aside) must stay green; the
two echo shapes above are the new pins, fail-before/
pass-after, converge/stable/echo-aside/delta-0/no-throw.

## Seams not looped

Claude: strength adequacy/combinations/dynamics/foundations,
other players hurt/losing, collapse art/GLB part naming
(envelope stated), unchecked-placement policy (refuse
implemented), 3D spot-picking, Kay live (brains offline),
full-app tsc CI, revision 0 + hash binding, child FK
references following a rebuild rename to the preserved aside
(rows preserved; canonical re-parenting Claude seam).

Pass 12 = migration defect above only, defects-only re-audit.
Generational verdict starts F7.
