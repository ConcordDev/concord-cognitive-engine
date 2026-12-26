# F6 independent re-audit 5 — Real physics in Concordia web (Pass 5)

**Verdict: trust it — small Pass 6 (migration shape only), then F7.
Not quite generational yet; nothing HIGH, no forgery, wind
reconciles, setting-off/cross-owner refused.**
Worktree clean at `61636aa390`; probes scratch only
(`f6-audit5-tmp/probe.mjs`, `probe2.mjs`), workspace TMPDIR.
No push/PR/merge/deploy/Tailscale/deletion. Unity diff zero.

## Reruns exact

- Server touched **55/55** (world-physics incl. pass5 pin,
  phase2-actions, inhabit, client-config), frontend
  panel+family+overnight **38/38**, ESLint changed files clean;
  full-app tsc owed CI (no frontend files changed in pass 5).
- Cumulative diff 14 files +2,516/−52; pass5 diff 2 files
  +131/−9. `f6.patch` 160,188 B sha `626c2af8…3560`,
  `f6-pass5.patch` 9,642 B sha `fedd2a67…e568a`, both
  reverse-apply OK, diff-check clean, Unity grep 0.
  Fail-before 0/1 log matches (schema-qualified ON never
  converges on pass-4 code).
- Walk: desktop 4 ASSERT PASS (combined 390-in-desktop-process
  timeout after, named in handoff), fresh-390 separate process
  9/9, screenshots-pass5 viewed (390 holds, "passed the
  checks we ran", no clipping).

## Audit-4 defects closed, re-executed

Probe 16 pass / 4 fail + probe2 2 pass / 8 fail; fails are the
Pass-6 addresses below (1 probe1 fail was auditor assertion
error — temp aside lives in temp schema, re-run green probe2).
- Schema-qualified ON every quoting form (`main.T`,
  `"main" . "T"`, `MAIN.T`, `main . T`, qualified trigger name
  `main.evil`, temp trigger ON `main.T`): converges has=true,
  one aside snapshot stable across 3 ensures, abort no longer
  live canonical, old row canonical + aside.
- Body refs: bare INSERT INTO, DELETE FROM, REPLACE INTO +
  JOIN + `T.column` qualifiers rewritten aside; aside firing
  echoes aside, canonical delta 0. Trigger name containing
  `ON main.T` text and escaped-quote name detach fine.
- Literals/comments preserved verbatim (`'keep FROM T -- x'`
  literal, `-- don't FROM T` comment) while real refs rewrite.
- Fresh: suite forgery/ask-first/wind/setting/owner pins green
  in rerun; safe/certified/guaranteed grep clean.

## Pass-6 defects, executed (migration 560 shape, remaining addresses)

Same corrupt-shape-only class; 560 unlanded in-stack, hence
small, not material. Detach rewrite is regex-shaped and treats
only `\s+` as the gap between keyword/schema/table:
1. **Comments are whitespace to SQLite, not to the rewrite** —
   `ON /*x*/ main.T`, `ON --x\n main.T`, `ON main /*x*/ . T`:
   abort trigger stays live canonical under aside name,
   has=false forever, snapshot per ensure (3 ensures → 3
   snapshots, verified). Body same address: `INSERT INTO /*x*/ T`
   aside firing writes canonical (delta +1 verified);
   `DELETE FROM /*x*/ T` deletes canonical row; `FROM /*x*/ T`,
   `JOIN /*x*/ T`, `FROM main /*x*/ . T` read canonical
   (echo missing aside, verified). Fix: comment-as-whitespace
   in ON/body/schema-dot gaps, literals still verbatim.
2. **Comma-join / parenthesized body refs read canonical** —
   `FROM T a, T b` (second ref), `FROM (T)`, `JOIN (T) b`:
   first ref rewrites, these don't; aside firing reads
   canonical rows, echo missing aside for aside-only probe row
   (verified). Preserved copy not semantically detached.
   Fix structurally in body-ref rewrite (table-list and
   parenthesized table factors), pins fail-before/pass-after.

Ensure must converge (has=true, aside count stable), rows +
aside preservation + literal preservation asserted, canonical
delta 0 and echo lands aside on body shapes.

## Seams not looped

Claude: strength adequacy/combinations/dynamics/foundations,
other players hurt/losing, collapse art/GLB part naming
(envelope stated), unchecked-placement policy (refuse
implemented), 3D spot-picking, Kay live (brains offline),
full-app tsc CI, revision 0 + hash binding, child FK
references following a rebuild rename to the preserved aside
(rows preserved; canonical re-parenting Claude seam).

Pass 6 = migration defects above only, defects-only re-audit.
Generational verdict starts F7.
