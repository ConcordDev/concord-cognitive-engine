# F6 independent re-audit 3 — Real physics in Concordia web (Pass 3)

**Verdict: trust it — small Pass 4 (migration shape only), then F7.
Not quite generational yet; nothing HIGH, no forgery, wind
reconciles, setting-off/cross-owner refused.**
Worktree clean at `de3eb853bb`; probes scratch only
(`f6-audit3-tmp/probe.mjs`), workspace TMPDIR. No push/PR/merge/
deploy/Tailscale/deletion. Unity diff zero.

## Reruns exact

- Server touched **53/53** (world-physics incl. pass3 pin,
  phase2-actions, inhabit, client-config), frontend
  panel+family+overnight **38/38**.
- ESLint changed server files clean; full-app tsc owed CI (no
  frontend files changed in pass 3, as claimed).
- Cumulative diff 14 files +2,179/−52; pass3 diff 2 files
  +159/−17. `f6.patch` 141,706 B sha `3eacbed6…db1e`,
  `f6-pass3.patch` 11,072 B sha `d2412631…299`, both
  reverse-apply OK, diff-check clean, Unity grep 0.
  Fail-before 0/1 log matches (view squat throws).
- Walk: desktop log 4 ASSERT PASS then combined-390
  TimeoutError (named in handoff); fresh-390 separate process
  9/9, squats aside preserved in DB dump, prior rows aside,
  new rows stored; screenshots-pass3 viewed (390 holds,
  passed-the-checks copy, no clipping).

## Audit-2 defect closed, re-executed

Probe 11 pass / 7 fail; every fail is a Pass-4 address below.
- View squat on table name, trigger squat on index name, CHECK
  table: ensure twice, has=true, squat preserved aside, valid
  inserts incl. previously-rejected owner, rows preserved.
- Collisions: aside + `_2` taken → `_3`, quoted view, view
  column list, schema-qualified view, all-names squats
  (view+trigger+view) repaired; index squat on other table
  preserved aside still UNIQUE there; generated-AS extra
  column harmless.
- Fresh: wind y-member stated 294 N = applied 294 N;
  setting-off `world_physics_off`, cross-owner `not_found`,
  zero rows; safe/certified/guaranteed grep clean; suite
  forgery/ask-first pins green in rerun.

## Pass-4 defects, executed (migration 560 shape, remaining addresses)

Same corrupt-shape-only class; 560 unlanded in-stack, hence
small, not material. Shape truth still incomplete around the
canonical table itself:
1. **Extra objects on canonical table pass has=true, inserts
   fail** — extra `UNIQUE INDEX evil ON t(owner_id)`: second
   same-owner insert throws UNIQUE. `BEFORE INSERT … RAISE
   (ABORT)` trigger for owner u1: insert throws. Ensure judges
   reserved names only, never other indexes/triggers on the
   table.
2. **Canonical index semantics unchecked** — key index with
   `owner_id COLLATE NOCASE`: has=true, distinct owners
   `U1`/`u1` same key rejected. Key predicate with extra
   `AND owner_id<>'u1'`: has=true (substring match), duplicate
   idempotency keys allowed for u1 — idempotency silently off.
   Verify collation + exact predicate.
3. **Rebuild preservation holes** — child table FK
   `REFERENCES t(id) ON DELETE CASCADE` with foreign_keys ON:
   rebuild DROP deletes child rows (child 1→0, canonical rows
   preserved). Extra-column values (`note='keepme'`) silently
   dropped on rebuild, no aside copy. FK-safe rebuild
   (rename-aside / defer) + preserve extra data aside.
4. **Temp-schema squat throws** — `CREATE TEMP VIEW
   conkay_world_physics_results …` beside canonical: ensure
   throws `no such column: rowid` (temp shadows dedupe UPDATE).
   Judge/drop temp squat or schema-qualify main.

Fix structurally in shape repair, pins fail-before/pass-after,
ensure idempotent, rows + aside preservation asserted.

## Seams not looped

Claude: strength adequacy/combinations/dynamics/foundations,
other players hurt/losing, collapse art/GLB part naming
(envelope stated), unchecked-placement policy (refuse
implemented), 3D spot-picking, Kay live (brains offline),
full-app tsc CI, revision 0 + hash binding.

Pass 4 = migration defects above only, defects-only re-audit.
Generational verdict starts F7.
