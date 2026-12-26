# F6 independent re-audit 4 — Real physics in Concordia web (Pass 4)

**Verdict: trust it — small Pass 5 (migration shape only), then F7.
Not quite generational yet; nothing HIGH, no forgery, wind
reconciles, setting-off/cross-owner refused.**
Worktree clean at `1965b53214`; probes scratch only
(`f6-audit4-tmp/probe.mjs`, `probe2.mjs`), workspace TMPDIR.
No push/PR/merge/deploy/Tailscale/deletion. Unity diff zero.

## Reruns exact

- Server touched **54/54** (world-physics incl. pass4 pin,
  phase2-actions, inhabit, client-config), frontend
  panel+family+overnight **38/38**, ESLint changed files clean;
  full-app tsc owed CI (no frontend files changed in pass 4).
- Cumulative diff 14 files +2,394/−52; pass4 diff 2 files
  +232/−17. `f6.patch` 153,280 B sha `829b0a54…253a`,
  `f6-pass4.patch` 17,377 B sha `019b7a8e…a0`, reverse-apply
  OK, diff-check clean, Unity grep 0. Fail-before 0/1 log
  matches (extra index not detached).
- Walk: desktop 4 ASSERT PASS, fresh-390 separate process
  8/8, screenshots-pass4 viewed (390 holds, "passed the
  checks we ran", no clipping).

## Audit-3 defects closed, re-executed

Probe 22 pass / 5 fail across both files; every fail is a
Pass-5 address below (3 probe setup-syntax shapes corrected
and re-run green in probe2).
- Extra unique index / abort trigger / update-rewrite trigger
  / expression `lower(owner_id)` unique / index+trigger pair:
  has=false before, detached aside, valid inserts/updates,
  aside count stable across repeated ensure.
- Collate: key `owner_id COLLATE NOCASE` rebuilt, U1/u1 stay
  distinct; lookup `design_id COLLATE NOCASE` rebuilt; key
  owner DESC rebuilt.
- Predicate: extra `AND owner_id<>'u1'` rebuilt, duplicate
  keys deduped to one, unique enforced after; weaker
  `IS NOT NULL`-only rebuilt (empty keys allowed);
  `length()>0` equivalent normalized, unique kept.
- Rebuild preservation: FK `ON DELETE CASCADE` child survives
  forced rebuild incl. ensure inside a transaction with
  foreign_keys ON; extra-column `note='keepme'` preserved in
  aside table; WITHOUT ROWID + extra index + FK child all
  preserved; referencing view restored to canonical (sees
  post-rebuild rows); extra nullable column tolerated in
  place, values untouched, no aside.
- Temp squats: temp view, temp table+trigger+rows, temp
  index-name on temp table — all aside preserved, canonical
  inserts work. Aside-name collisions (`_squat560`, `_2`
  taken) land aside stable.
- Fresh: suite forgery/ask-first/wind/setting pins green in
  rerun; safe/certified/guaranteed grep clean.

## Pass-5 defects, executed (migration 560 shape, remaining addresses)

Same corrupt-shape-only class; 560 unlanded in-stack, hence
small, not material. Extra-object detach is regex-shaped and
two addresses escape it:
1. **Schema-qualified trigger target never detaches** —
   `CREATE TRIGGER evil BEFORE INSERT ON main.<table> …`
   (also `"main"."<table>"`, `[main].[<table>]`,
   `` `main`.`<table>` ``): ensure recreates it renamed but
   still ON the canonical table, drops the original, so the
   abort trigger stays live under the aside name; has=false
   forever and every ensure adds another aside snapshot
   (verified: 3 ensures → 3 snapshots, trigger renamed each
   round, insert still RAISE(ABORT)). The ON-rewrite regex
   matches only the bare/quoted/bracketed table name, not a
   schema-qualified one. (Schema-qualified index target is
   SQLite syntax error — unreachable; `main.evil` index name
   detaches fine.)
2. **Aside trigger body still writes canonical** — extra
   `AFTER INSERT … BEGIN INSERT INTO <table> … END` detaches
   onto the aside snapshot, but the body reference is not
   rewritten: inserting into the aside snapshot fires it and
   adds a row to the canonical table (delta +1 verified).
   Canonical inserts/updates are clean; the preserved copy
   is not semantically detached. Rewrite body references to
   the aside table with the ON target.

Fix structurally in the detach rewrite (schema-qualified ON
forms + body references), pins fail-before/pass-after, ensure
converges (has=true, aside count stable), rows + aside
preservation asserted.

## Seams not looped

Claude: strength adequacy/combinations/dynamics/foundations,
other players hurt/losing, collapse art/GLB part naming
(envelope stated), unchecked-placement policy (refuse
implemented), 3D spot-picking, Kay live (brains offline),
full-app tsc CI, revision 0 + hash binding, child FK
references following a rebuild rename to the preserved aside
(rows preserved; canonical re-parenting Claude seam).

Pass 5 = migration defects above only, defects-only re-audit.
Generational verdict starts F7.
