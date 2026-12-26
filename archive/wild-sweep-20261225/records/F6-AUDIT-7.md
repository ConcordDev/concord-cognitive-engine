# F6 independent re-audit 7 — Real physics in Concordia web (Pass 7)

**Verdict: trust it — small Pass 8 (migration shape only), then F7.
Not quite generational yet; nothing HIGH, no forgery, wind
reconciles, setting-off/cross-owner refused.**
Worktree clean at `6a90865ab8`; probes scratch only
(`f6-audit7-tmp/probe.mjs`, `probe2.mjs`), workspace TMPDIR.
No push/PR/merge/deploy/Tailscale/deletion. Unity diff zero.

## Reruns exact

- Server touched **57/57** (world-physics incl. pass7 pin,
  phase2-actions, inhabit, client-config), frontend
  panel+family+overnight **38/38**, ESLint changed files clean;
  full-app tsc owed CI (no frontend files changed in pass 7).
- Cumulative diff 14 files +2,968/−52; pass7 diff 2 files
  +151/−4. `f6.patch` 184,035 B sha `8424e540…0ab66`,
  `f6-pass7.patch` 11,041 B sha `8e796bc6…5851`, both
  reverse-apply OK, diff-check clean, Unity name grep 0.
  Fail-before 0/1 log matches (nested comma echo missing aside
  on pass-6 code).
- Walk desktop 9 ASSERT PASS, fresh-390 separate process 9/9,
  screenshots-pass7 viewed (desktop + 390 holds, "passed the
  checks we ran", 7,848 N stated, no clipping).
- Safe/certified/guaranteed grep over panel/lib/migration: clean.

## Audit-6 defects closed, re-executed

Independent probe 126 pass / 5 fail; every fail is a Pass-8
address below (the one-snapshot expectation on the evil-index
shape is not counted a defect: extra-index detach + trigger
detach legitimately make two snapshots).
- Nested comma: schema/quoted second factor, INDEXED BY on
  first/second nested factor, outer comma then nested group,
  two nested groups, UNION second branch, CASE/DELETE/UPDATE
  EXISTS, VALUES factor then comma, CROSS JOIN nested comma:
  all detach, echo aside, canonical delta 0, one stable
  snapshot, canonical insert does not fire the aside copy.
- INDEXED BY: JOIN factor, AS/comment alias + comment gaps +
  bracket index, schema-qualified ref no alias: hint dropped,
  preserved copy fires, echo aside. Subquery scalar
  select-list column named like the table stays a column
  while real factors detach. WHEN-clause nested comma +
  INDEXED BY detaches and echoes aside.
- Unreachable, verified: alias named `indexed` is a SQLite
  syntax error at creation; a main trigger body cannot
  reference temp objects (`trigger … cannot reference objects
  in database temp`), so temp-schema body refs do not exist.
- Fresh setting variants: only exact `"1"` on
  (undefined/empty/0/true/`"1 "`/`" 1"`/`"01"` all off).
  Forgery/wind/owner suite pins green in the 57 rerun.

## Pass-8 defects, executed (migration 560 shape, remaining addresses)

Same corrupt-shape-only class; 560 unlanded in-stack, hence
small, not material. Root cause is one regex: `IDENT` quoted
alternatives (`"[^"]+"`, `` `[^`]+` ``) do not allow SQLite's
doubled-quote escapes inside quoted identifiers, so an
identifier containing an escaped quote is matched only up to
the first doubled quote.
1. **Escaped-quote alias keeps the hint** —
   `FROM T AS "a""b" INDEXED BY idx_world_physics_lookup`
   (and backtick form `` AS `a``b` ``): alias match stops at
   `"a"`, the INDEXED BY drop never matches, preserved aside
   copy throws `no such index: idx_world_physics_lookup`
   when fired (verified both quoting forms).
2. **Escaped-quote index name mangles the ref** —
   extra index `"idx""evil"` + body
   `FROM T INDEXED BY "idx""evil"`: drop removes only
   `INDEXED BY "idx`, leaving `""evil"` glued to the aside
   ref; firing throws
   `no such table: main.…_squat560_2"evil` (verified).
   Backtick form `` INDEXED BY `idx``evil` `` is worse:
   ensure itself throws `near "`evil`": syntax error`
   (verified). The extra index alone also recreates under a
   mangled name (`idx"evil_squat560"evil`) via the same
   `IDENT` in `renameObjectSql`.

Fix structurally: quoted-identifier alternatives in `IDENT`
allow doubled-quote escapes (`"(?:[^"]|"")+"`,
`` `(?:[^`]|``)+` ``), covering alias, index-name and
object-rename matches in one place. Pins fail-before/
pass-after: escaped-quote alias (both forms), escaped-quote
index hint (both forms), ensure converges has=true, aside
stable, firing echoes aside with canonical delta 0, no
throw from ensure or firing.

## Seams not looped

Claude: strength adequacy/combinations/dynamics/foundations,
other players hurt/losing, collapse art/GLB part naming
(envelope stated), unchecked-placement policy (refuse
implemented), 3D spot-picking, Kay live (brains offline),
full-app tsc CI, revision 0 + hash binding, child FK
references following a rebuild rename to the preserved aside
(rows preserved; canonical re-parenting Claude seam).

Pass 8 = migration defects above only, defects-only re-audit.
Generational verdict starts F7.
