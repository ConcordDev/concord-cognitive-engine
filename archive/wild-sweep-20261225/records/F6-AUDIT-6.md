# F6 independent re-audit 6 — Real physics in Concordia web (Pass 6)

**Verdict: trust it — small Pass 7 (migration shape only), then F7.
Not quite generational yet; nothing HIGH, no forgery, wind
reconciles, setting-off/cross-owner refused.**
Worktree clean at `f29c1a4943`; probes scratch only
(`f6-audit6-tmp/probe.mjs`), workspace TMPDIR.
No push/PR/merge/deploy/Tailscale/deletion. Unity diff zero.

## Reruns exact

- Server touched **56/56** (world-physics incl. pass6 pin,
  phase2-actions, inhabit, client-config), frontend
  panel+family+overnight **38/38**, ESLint changed files clean;
  full-app tsc owed CI (no frontend files changed in pass 6).
- Cumulative diff 14 files +2,821/−52; pass6 diff 2 files
  +330/−25. `f6.patch` 175,731 B sha `3075b872…1e53`,
  `f6-pass6.patch` 20,956 B sha `dd39b0a7…54e5`, both
  reverse-apply OK, Unity grep 0. Fail-before 0/1 log matches
  (`ON /*x*/ main.T` never converges on pass-5 code).
- Walk desktop 9 ASSERT PASS, fresh-390 separate process 9/9
  (first two 390 timeouts named in handoff), screenshots-pass6
  viewed (390 holds, "passed the checks we ran", no clipping).
- Safe/certified/guaranteed grep: only the negative panel pin
  and `factorOfSafety` field name.

## Audit-5 defects closed, re-executed

Probe 25 pass / 5 fail; fails are the Pass-7 addresses below
(1 fail was auditor's wrong index name, re-run with the real
`idx_world_physics_lookup` still fails — see defect 2).
- Comments as whitespace: `ON /*x*/ main.T`, `ON --x\n main.T`,
  `ON main /*x*/ . T`, `ON/*x*/T` no-space, `CREATE /*x*/ TRIGGER`:
  converges has=true, one aside snapshot stable across 3 ensures,
  abort dead canonical, rows preserved.
- Body comment gaps: `INSERT /*x*/ INTO`, `INSERT INTO /*x*/ T`,
  `REPLACE /*x*/ INTO`, `DELETE /*x*/ FROM`, `UPDATE OR /*x*/ IGNORE`,
  `FROM/*x*/T`, qualifier comment dots: aside firing echoes aside,
  canonical delta 0.
- Comma/paren factors: `FROM T a, T b`, `FROM (T)`, `JOIN (T) b`,
  `FROM (/*x*/T)`, AS aliases, EXISTS-subquery comma, UNION second
  FROM, CROSS /*x*/ JOIN, INSERT…SELECT FROM T,T, CASE/EXISTS,
  paren-join then comma: all detach, echo aside, delta 0.
- Literals/comments verbatim (`'keep FROM T -- x'`,
  `/* FROM T , T */`) while real refs rewrite.

## Pass-7 defects, executed (migration 560 shape, remaining addresses)

Same corrupt-shape-only class; 560 unlanded in-stack, hence
small, not material. Preserved aside copy is not yet fully
semantically detached/usable in two shapes:
1. **Comma inside nested parens reads canonical** —
   `FROM ((T a, T b))`, `FROM (((T a, T b)))`,
   `JOIN ((T a, T b))`: first factor rewrites, comma factor
   does not (echo missing aside, verified; rewritten SQL shows
   bare canonical second factor). `commaIsTableList` judges the
   comma's own paren level: its opening paren is preceded by
   `(` not FROM/JOIN/comma, so it returns false. Builder probe
   covered `FROM ((T))` single factor, not comma at depth ≥2.
   Fix structurally: walk out through nested factor parens to
   the FROM/JOIN/comma that opened the factor, SELECT at any
   intervening level still means subquery select-list.
2. **`INDEXED BY` aside copy unusable** — body
   `FROM T INDEXED BY idx_world_physics_lookup`: table rewrites
   aside, index name does not; aside snapshot carries no such
   index, firing the preserved copy throws
   `no such index: idx_world_physics_lookup` (verified).
   Canonical path clean. Fix: recreate canonical indexes on
   the aside snapshot under aside names and rewrite
   `INDEXED BY <name>`, or drop the INDEXED BY hint in the
   detached rewrite (hint only, semantics preserved);
   `NOT INDEXED` already fine.

Ensure must converge (has=true, aside count stable), rows +
aside preservation + literal preservation asserted, canonical
delta 0 and echo lands aside on body shapes, pins
fail-before/pass-after.

## Seams not looped

Claude: strength adequacy/combinations/dynamics/foundations,
other players hurt/losing, collapse art/GLB part naming
(envelope stated), unchecked-placement policy (refuse
implemented), 3D spot-picking, Kay live (brains offline),
full-app tsc CI, revision 0 + hash binding, child FK
references following a rebuild rename to the preserved aside
(rows preserved; canonical re-parenting Claude seam).

Pass 7 = migration defects above only, defects-only re-audit.
Generational verdict starts F7.
