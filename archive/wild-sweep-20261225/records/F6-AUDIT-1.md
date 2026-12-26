# F6 independent audit 1 — Real physics in Concordia web

**Verdict: trust the core, material Pass 2, then F7. Not generational yet.**
Nothing here says game physics became evidence: engineering verdict, named
failing part, couldnt/neither state, setting-off check/place refusal, and
stored-owner physics actions are real. But owner-binding, wind arithmetic,
invalid-input persistence, latest-row read/place, closeness, and panel
false-states are executed defects, not polish.

Worktree clean at `e0bf1a714e`; probes scratch only
(`f6-audit1-tmp/probe*.mjs`), workspace TMPDIR. No push/PR/merge/deploy/
Tailscale/deletion. Unity diff zero.

## Reruns exact

- Server touched **44/44** (world-physics 10/10, phase2-actions, inhabit,
  client-config), frontend panel+family+overnight **31/31** (panel 5/5).
- ESLint changed server clean; frontend 0 errors, 1 pre-existing
  `useClientConfig.ts` warning. Scoped tsc: only the 2 claimed
  pre-existing `lib/api/base.ts` process-type errors; full tsc owed CI.
- Diff 13 files +1,387/−34 exact; `f6.patch` 90,502 B sha256
  `95d55be1…f13`, reverse-apply OK; diff-check clean; Unity grep 0.
- Live main `efb1a5509d` is ancestor; stack 65 commits; migration 560 in
  stack, main 562 present, 561 absent (F7). Setting exact-`1` verified
  server + client-config variants (`true/yes/0/blank/space-1` all off).
- Walk artifacts: desktop log 15 ASSERT PASS, screenshots 01–11 viewed
  (fails desktop, 390, setting-off). Two evidence caveats below: combined
  walk timed out at the 390 goto after desktop assertions (separate 390
  screenshot exists), and setting-off screenshot is a lens error page.

## What held under adversarial probe

- People/cart frame loads exact (10×80×9.81 UDL; cart 4,905 N midspan
  split, never supports); original IR byte-identical.
- Weak cart fails naming DECK/M1a, demand 1.4715e9 > capacity 2.5e8 Pa,
  animation start DECK, deterministic timeline, not-a-simulation copy,
  game-load label separate verbatim.
- No supports → NOT_COMPUTED couldnt, neither animation. No load path →
  couldnt named. Cross-account physics check/read not_found; client
  artifact/verdict refused; ask-first + bridge HIGH for physics-check/place.
- Reload/replay solver-count pin in suite; concurrent same-key one row;
  place requires current holds/fails, FAIL damaged / PASS-WARN standing,
  true envelope dims, price-0/private blueprint, same building replaced.
- Beam/plate/joint targets only where already loaded; joint wind shear,
  people/cart compression, beam/plate pointLoad (mapping adequacy is
  Claude seam, totals below are not).

## Pass-2 defects, executed

1. **HIGH — owner binding can be forged and another owner's building
   taken over.** `inhabit.manifest` with client IR + `designId:"victim"`
   stores an artifact `designId/artifactId:"victim"`, owner attacker;
   `inhabit.spawn` then spawns under victim identity. Separately,
   `spawnArtifact` existing-building lookup matches blueprint
   `designId` only, ignoring building/DTU owner: planting another
   owner's building with same designId, owner's physics-place updated
   that row in place (position/dims/state changed, owner fields left
   victim's) and returned it as placed. Fix both addresses: IR manifest
   cannot claim a saved/other design id (namespace unsaved or require
   owned row), spawn binding is owner+design (other-owner row never
   updated/returned), pins forged-identity + other-owner building
   byte-unchanged. Related ask-first bypass: `inhabit.spawn` classifies
   compute and `inhabit.manifest` compute, so an agent can place via
   manifest+spawn without the physics-place ask-first card; classify/
   ask-first spawn (and name edit/manifest) consistently.

2. **Wind stated total ≠ applied total.** Envelope 3×2 m, member 6 m:
   stated exposed 6 m², total 1,470 N; applied 490 N/m × 6 m = 2,940 N.
   Member along Y, envelope 1.2×6×0.2: stated 58.8 N, applied 294 N.
   `perM = q × height` over member length ignores envelope width and
   orientation. Fix so stated area/total/appliedAs/derived UDL reconcile
   exactly for x/y/diagonal members (or redefine exposed area honestly
   from member geometry and say so), pin total applied = stated total.

3. **Invalid scenario/people are stored couldnt rows and run the solver.**
   Bogus scenario, people 0/2.5/"10"/201 all returned ok couldnt, solver
   count 1, five rows persisted; latest invalid then blocks place with
   "not checked" despite an earlier current holds. Validate scenario/
   inputs before solve/store: error, no row, no solver run, earlier
   current result still placeable.

4. **Read/place are latest-row only, not current-version.** Edit away,
   check fails, edit back to the exact checked hash: read says
   superseded/result null although history contains current-hash holds
   marked not superseded. With 11 superseded rows after, current row
   falls outside LIMIT 10 entirely. Select latest row matching current
   design hash for state/place; history marks superseded per row;
   history cap/truncation named. Pin edit-back + cap.

5. **Holds can have no closeness.** Beam cart check PASS/holds with
   `closeness:null`, headline without how-close, parts [] — prompt:
   holds show how close it came. Derive margin/closeness for beam/
   plate/joint paths or return couldnt/named no-margin state, never
   bare holds. Also closeness pct rounds tiny utilization to "0%"
   (0.029% shown 0%); show enough precision / "<0.1%".

6. **Panel false states.** Initial load and read failure both render
   "Not checked yet" (read error swallowed); changing World leaves the
   previous world's result shown and Place enabled until fetch returns;
   blank position input sends `Number("")=0` (invented coordinate,
   server never-invented rule bypassed by client); check idempotency
   key is cleared even when the request fails, so a lost-response retry
   mints a new key/row; history count includes the current result as
   "Earlier checks"; Improve with no `onImprove` only scrolls to top,
   not opens same design. Fix loading/error/stale-world invalidation,
   required numeric position, retain key until confirmed outcome,
   history excluding current, real Improve route/link. Text claim
   ≥14px is false for game-load/history (`text-xs`) and SVG labels.

7. **Place position silently ignored / unbounded.** Second place at
   (100,0,100) returned idempotent same building still at (0,0,0),
   panel would say placed; position 1e308 accepted and stored. Move/
   update on re-place or refuse/say already placed at stated coords;
   bound coordinates to world-plausible range. Pin both.

8. **Migration 560 shape truth incomplete.** Wrong partial predicate
   (`WHERE owner_id<>'u1'`) passes has-schema with duplicate u1 keys
   present; lookup ASC passes; wrong column types / no PK / duplicate
   ids pass; WITHOUT ROWID duplicate keys throw; index-name table
   squat throws. Verify predicate, direction, types/PK; repair or
   fail-closed named, rows preserved. (F2–F5 class; unlanded in-stack.)

9. **Walk evidence false positives.** Setting-off screenshot 11 is
   "The conkay lens hit an error" (frontend log: WebGL context
   creation failed); walk-off asserted section count 0 on the error
   page, so panel-hidden was not walked clean (API refusal + panel
   unit test do hold). Combined walk log ends in 390 goto timeout
   after 15 desktop passes; separate 390 screenshot shows stored
   result mid-drawer. Re-walk setting-off asserting build page loaded
   + section absent, fresh 390 exact-final, screenshots viewed.

10. **Attribution/animation identity edges.** Pre-existing crushing
    load case + 1 person: headline "can't hold under people standing"
    naming old-crush check — combined-load attribution must say
    scenario load is additional and the failing case may pre-date it.
    Failing target outside `parts` (beam/assembly) renders collapse
    scene with no failed-first part highlighted; many parts make
    negative rect widths. Include target in scene parts / named
    fallback, cap/label part rendering. Placed manifest has no GLB
    (solve `withGlb:false`): building is envelope fallback, panel
    never says so — say envelope/no-mesh on screen or carry GLB.

## Seams not looped

Claude: strength adequacy per load, load combinations/dynamics/fatigue/
foundations, other players hurt/losing things, collapse realism/art,
GLB part-node naming, unchecked-placement policy (refuse implemented),
world spot-picking discovery, Kay live wording (brains offline),
full-app tsc CI. Revision 0 + design-hash binding named in handoff.

Pass 2 = defects 1–10, pins fail-before/pass-after, walk owner-forgery
refusal + wind numbers + invalid input + edit-back + setting-off clean
desktop + fresh 390, defects-only re-audit. Generational starts F7.
