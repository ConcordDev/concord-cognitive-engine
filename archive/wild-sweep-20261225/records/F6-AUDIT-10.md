# F6 independent re-audit 10 — Real physics in Concordia web (Pass 10)

**Verdict: trust it — small Pass 11 (migration shape only), then F7.
Not quite generational yet; nothing HIGH, no forgery, wind
reconciles, setting-off/cross-owner refused.**
Worktree clean at `4a59418d5c`; probes scratch only
(`f6-audit10-tmp/probe.mjs`, `probe2.mjs`, `probe3.mjs`,
`probe4.mjs`), workspace TMPDIR. No push/PR/merge/deploy/
Tailscale/deletion. Unity diff zero.

## Reruns exact

- Server touched **60/60** (world-physics incl. pass10 pin,
  phase2-actions, inhabit, client-config), frontend
  panel+family+overnight **38/38**, ESLint changed files clean;
  full-app tsc owed CI (no frontend files changed in pass 10).
- Cumulative diff 14 files +3,474/−52; pass10 diff 2 files
  +208/−11. `f6.patch` 212,175 B sha `4b2efe09…b5f6`,
  `f6-pass10.patch` 16,490 B sha `15d3c1de…dbe`, both
  reverse-apply OK, diff-check clean, Unity name grep 0.
  Fail-before 0/1 log matches (zero-gap `FROM'T'` echo missing
  aside on pass-9 code).
- Walk desktop 10 ASSERT PASS, fresh-390 separate process
  10/10 (final console label still read PASS9, named in
  handoff; assertions are pass-10), screenshots-pass10 viewed
  (desktop + 390 holds, "passed the checks we ran", 7,848 N
  stated, no clipping).
- Safe/certified/guaranteed grep over panel/lib/migration: clean.

## Audit-9 defect closed, re-executed

Independent probes (probe 1: 184 pass / 3 fail, all three
auditor expectation errors or unreachable, verified in probe 2;
probe 3: 43 pass / 3 fail, one expectation error and the two
Pass-11 addresses below; probe 4: defect verification):
- Zero-gap beyond the pin: `JOIN('T')`, `CROSS/INNER/LEFT OUTER/
  NATURAL JOIN'T'`, comma second factor `,'T'`, both-zero
  `FROM'T','T'`, nested `FROM(('\''T'\'' a,'\''T'\'' b))`,
  subquery `FROM(SELECT … FROM'T')`, EXISTS/UNION/CASE zero-gap,
  `REPLACE INTO'T'`, `INSERT OR IGNORE INTO'T'`,
  `UPDATE OR IGNORE'T'`, VALUES-form `INSERT INTO'T'`,
  `FROM'T'WHERE`, `FROM'T'AS'café'INDEXED BY'idx…'`,
  `FROM[T][café]` bracket alias + bracket hint, `AS[café]`,
  `FROM'T'NOT INDEXED`, `SELECT'T'.id` qualifier,
  comment-then-zero `FROM/*x*/'T'`, `FROM'main'/*x*/.'T'`,
  WHEN-clause `EXISTS(… FROM'T')`, `UPDATE'T'SET`,
  `FROM[T]AS[café]INDEXED BY[idx…]`: detach, converge has=true,
  one stable snapshot, echo aside, canonical delta 0, canonical
  insert does not fire aside copy.
- Zero-gap ON: `ON main.'T'`, temp `ON'main'.'T'`,
  `CREATE TRIGGER'evil' … ON'T'`, `ON/*x*/'T'`: converge,
  stable, canonical inserts work.
- Literals/comments carrying zero-gap text verbatim while the
  real ref rewrites; bare merged keyword table (`FROM<T>`) and
  single-quoted other table (`FROM'T''café'`, one literal
  identifier `T'café`) read the other table, not rewritten;
  legit glued alias `FROM"T"café` rewrites with alias intact.
- Expectation errors, not defects: CROSS JOIN aside echo count
  is 2 (unconstrained second factor over snapshot rows; aside
  SQL correctly `CROSS JOIN"squat…"`); `LEFT JOIN'T' b
  ON'T'.id` errors in the original too (alias shadows table
  qualifier); `FROM'T'ORDER BY … LIMIT 1` echoes the first
  snapshot row, rewrite correct. Unreachable: other-schema
  trigger body (SQLite rejects at CREATE), CTE-then-INSERT in
  trigger body (syntax error).
- Setting variants fresh: only exact `"1"` on
  (unset/empty/0/`" 1"`/`"1 "`/`"01"`/true/TRUE all off).
  Forgery/wind/owner suite pins green in the 60 rerun.

## Pass-11 defects, executed (migration 560 shape, remaining addresses)

Same corrupt-shape-only class; 560 unlanded in-stack, hence
small, not material. Canonical is protected in both (converges,
delta 0); the preserved aside copy is broken or wrong:

1. **Escaped-quote other-table ref mangled** — a different table
   whose name starts with the canonical name plus an escaped
   quote, `FROM"T""café"` (identifier `T"café`) or
   ``FROM`T``café` ``: the standalone ref match rewrites the
   `"T"` / `` `T` `` prefix inside the longer identifier.
   Double-quoted form: aside copy throws
   `no such table: main.…_squat560"café` when fired (original
   fires, echo reads other table). Backtick form: aside copy
   silently reads the aside snapshot (alias `café`) instead of
   the other table — echo owner wrong, no throw. The
   single-quoted spelling is already safe (masked whole).
   Fix structurally: a quoted canonical ref match must not be
   followed by a doubled-quote continuation (`""` / ` `` `) —
   the whole identifier must equal the table name — in every
   ref position (FROM/JOIN/comma/qualifier/ON/keyword).
2. **UPSERT conflict-target aside copy throws** —
   `INSERT INTO'T' … ON CONFLICT(id) DO UPDATE …` fires on
   canonical (PK `id`) but the aside snapshot table carries no
   PRIMARY KEY/UNIQUE, so firing the preserved copy throws
   `ON CONFLICT clause does not match any PRIMARY KEY or UNIQUE
   constraint`. `ON CONFLICT DO NOTHING` (no target) already
   works aside. Fix structurally: preserve the canonical
   PK/unique shape on the aside snapshot, or rewrite the
   detached upsert to a form that fires aside with the same
   semantics; builder's choice, pinned either way.

Pins fail-before/pass-after both classes (dq + backtick
other-table, upsert target), converge/stable/echo-aside/
delta-0/no-throw asserted; legit glued alias `FROM"T"café`
and `ON CONFLICT DO NOTHING` stay green.

## Seams not looped

Claude: strength adequacy/combinations/dynamics/foundations,
other players hurt/losing, collapse art/GLB part naming
(envelope stated), unchecked-placement policy (refuse
implemented), 3D spot-picking, Kay live (brains offline),
full-app tsc CI, revision 0 + hash binding, child FK
references following a rebuild rename to the preserved aside
(rows preserved; canonical re-parenting Claude seam).

Pass 11 = migration defects above only, defects-only re-audit.
Generational verdict starts F7.
