# F6 independent re-audit 2 — Real physics in Concordia web (Pass 2)

**Verdict: trust it — small Pass 3 (migration shape only), then F7.
Not quite generational yet; nothing HIGH, no forgery/takeover, wind
reconciles, invalid refused, edit-back current.**
Worktree clean at `45a72d9c23`; probes scratch only
(`f6-audit2-tmp/probe*.mjs`), workspace TMPDIR. No push/PR/merge/
deploy/Tailscale/deletion. Unity diff zero.

## Reruns exact

- Server touched **52/52** (world-physics incl. 8 pass2 pins,
  phase2-actions, inhabit, client-config), frontend
  panel+family+overnight **38/38** (panel 12/12).
- ESLint server changed clean; frontend 0 errors / 1 warning
  (`set-state-in-effect` fetch-in-effect, as claimed). Scoped tsc:
  only the 2 pre-existing `lib/api/base.ts` process-type errors;
  full tsc owed CI.
- Cumulative diff 14 files +2,037/−52; pass2 diff 8 files +759/−127.
  `f6.patch` 134,543 B sha `b135e3f2…719a`, `f6-pass2.patch`
  79,620 B sha `d693029f…1f2f`, both reverse-apply OK, diff-check
  clean, Unity grep 0. Fail-before server 0/8 + frontend 0/7 logs
  match.
- Walk: pass2 log 24 ASSERT PASS, 390 log 2, setting-off log 4;
  screenshots-pass2 viewed (wind `<0.1%` closeness, setting-off is
  the real build page with sibling sections visible, panel absent —
  audit-1 evidence defect closed).

## Audit-1 defects closed, re-executed

Probe 1+2 (wind/invalid/bounds/cross-owner/forgery/edit-back/
migration):
1. **Forgery/takeover closed.** IR manifest with `designId:"victim"`,
   `unsaved:u2:…`, or own saved id + foreign IR all namespace
   `unsaved:u1:<hash>`, owner u1, victim never claimed. Saved victim
   id alone refused. Foreign artifact spawn/get/stress/edit all
   `not_found`; anon manifest `unsaved:anon:…` unstored, spawn by u1
   `not_found`. Ask-first HIGH: inhabit.spawn/manifest/edit +
   physics-check/place; stress/get/physics-result compute/read.
   Other-owner building byte-unchanged pin in suite.
2. **Wind reconciles x/y/diagonal/audit-1 shapes:** stated total =
   applied UDL × member length exactly (294/294/2,450/1,470 N),
   exposed basis stated (extent along member × height).
3. **Invalid refused before store:** bogus/PEOPLE scenario,
   people 0/−1/2.5/"10"/201/NaN/missing all `bad_scenario`/
   `bad_people`, no rows; earlier holds still placeable. Extra
   inputs on cart/wind/people normalized away (not stored/stated).
4. **Edit-back current beyond cap:** 12 superseded rows after,
   edit back → current holds, history 10 of 13 truncated named,
   current excluded from history list, place standing. Other-world
   read not_checked (world isolation).
5. **Closeness:** no-margin holds = couldnt (suite), tiny labelled
   `<0.1%` in headline + screenshot, never bare `0%`.
6. **Panel:** keyed loading/read-error (never false not-checked),
   stale world/build result unshown, blank/non-finite/over-bound
   position refused client+server, check key retained until
   confirmed outcome, history excludes current with showing-X-of-Y,
   Improve opens/focuses real section or named error, no `text-xs`.
7. **Move/bounds:** re-place moves with `moved`+actual position;
   ±100,000 accepted, 100,001/1e308/string/NaN/Infinity/null/
   missing refused `position_*`.
8. **Migration core:** predicate/direction/types/PK/without-rowid/
   index-table-squat shapes repaired rows preserved (suite).
9. **Walk evidence:** setting-off real page + fresh 390 exact-final.
10. **Attribution/scene/envelope:** pre-existing crushing named
    possibly pre-dating + additional-load headline (suite); failing
    part in scene parts, capped `+N more`; envelope/no-GLB stated
    result/panel/placed message.
- Fresh: cross-owner check/read/place `not_found`; setting-off
  check/place `world_physics_off`; safe/certified/guaranteed grep
  clean.

## Pass-3 defect, executed (migration 560 shape, remaining addresses)

Same class as audit-1 #8, three shapes the repair still misses:
1. **View squat throws** — `CREATE VIEW conkay_world_physics_results
   AS SELECT 1 AS id`: ensure throws `view … already exists`
   (tableExists only sees type='table', create collides).
2. **Trigger index squat unrepaired** — trigger named
   `idx_world_physics_lookup`: has-schema false forever, ensure
   never drops/recreates (index-name squat repair covers tables,
   not triggers/views).
3. **CHECK constraint passes has=true, inserts fail** — table with
   `CHECK(owner_id<>'u1')`: has-schema true, u1 insert throws
   CHECK constraint. Shape truth must verify no extra CHECK/
   constraint that rejects valid rows, or rebuild preserving rows.

Fix structurally in the shape repair (any non-table squat on table/
index names renamed aside preserving rows; constraint-bearing
table rebuilt), pins fail-before/pass-after, ensure idempotent.
Unlanded in-stack, corrupt-shape only — hence small, not material.

## Seams not looped

Claude: strength adequacy/combinations/dynamics/foundations, other
players hurt/losing, collapse art/GLB part naming (envelope stated),
unchecked-placement policy (refuse implemented), 3D spot-picking,
Kay live (brains offline), full-app tsc CI, revision 0 + hash
binding. Extra-input normalization named above.

Pass 3 = migration defect only, defects-only re-audit.
Generational verdict starts F7.
