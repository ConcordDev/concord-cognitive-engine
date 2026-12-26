# F6 PREP — Real physics in Concordia (web world only)

Read-only prep, 2026-12-25, parallel to F3. Sources: prompt F6, AUDIT.md F6 row,
`server/lib/conkay/inhabit/{manifest,spawn,roundtrip,solve,stress,index,scale}.js`,
`server/domains/conkay-design.js` inhabit actions (HEAD stack), `BuildingRenderer3D.tsx`,
load-case shapes in `build/catalogue.js` + `catalogue-domains.js`, margins in `build/size.js`.
No code/wt/Unity touched. Unity archive untouched by F6, full stop.

## The one rule

**Game physics is never evidence.** Engineering result decides holds/fails; animation
only shows that result. Game-load (`stress.js`, `GAME_LOAD_LABEL` = "GAME-LOAD —
deterministic district load model in game units; NOT an engineering verdict") keeps its
own label, never changes/merges/hides engineering. Copy: "passed/failed the checks we
ran", never safe/certified/guaranteed. Collapse animation is illustration of a named
failure, labelled as such on screen.

## Existing contracts (exact)

### manifest.js
- `buildSpawnManifest({designId, revision>=0 int, envelopeM{widthM,depthM,heightM}>0,
  verdict, massKg?, glb?, material?, floors?, openings?, displayScale?, worldId?,
  position?, rotationY?}) -> {ok,manifest}|{ok:false,error,label,message}`.
- Verdict classify: PASS/WARN = verified-pass, FAIL = verified-fail (spawns labelled
  damaged), missing/NOT_COMPUTED/ERROR/stale/withdrawn = unverified → refused
  `design_unverified`. Envelope never invented.
- `manifestHash` sha256 canonical body (hash/issuedAt/blueprint mirror excluded);
  `verifyManifestHash` tamper check. Manifest carries verdict verbatim, envelope, mass,
  GLB ref, walk-inside scale check, world_buildings row + blueprint DTU body.

### solve.js
- `solveDesignSnapshot(ir,{designId,revision,withGlb,includeGlbBytes})` → openDesign
  all solvers; verdict from summary: fail>0 FAIL, error>0 ERROR, runs=0 or
  notComputed>0 NOT_COMPUTED, warn>0 WARN, else PASS. `failing[]/notComputed[]/errors[]`
  = {solver,target} only — **no margin/closeness in verdict** (see gap below).
- Envelope/mass from tessellated parts (mm→m), solver mass preferred labelled, GLB
  content-addressed `conkay-glb:sha256:…`, 1 unit = 1 mm.
- `defaultSolve` edits via applyEdits unit-checked, chainSteps via runChain, text-only
  refuses (planner seam).

### roundtrip.js
- `createArtifact(design)` refuses where manifest refuses. `beginEdit` withdraws verdict
  + manifest immediately, previousVerdict status/revision only not quotable.
  `roundTripEdit` onWithdrawn before solver awaited; solve fail → original unchanged;
  success → revision+1 same artifact/design id, new verdict/manifest, GLB not regenerated
  is withdrawn never carried.

### spawn.js
- `spawnArtifact(db,{artifact,ownerId,worldId,position,emit,now})`: auth required,
  manifest required + hash verified, world/position required never invented, overlap
  PAD=6, blueprint DTU mint price-0/private, world_buildings insert/update, emit
  world:building-spawned. Idempotent (artifactId,revision,worldId); new revision updates
  same building row dims/state + re-emits — **this is the Improve-it replace path**.
- Binding lookup: blueprint meta kind=conkay-design + designId scan of world rows.

### stress.js (game-load, NOT F6 evidence)
- `runInWorldStress(source,{scenario,magnitude,gameMaterial,floors,healthPct,runStress})`
  district model, receipt kind conkay.inhabit.stress-receipt, gameLoad vs
  engineeringVerdict separate verbatim, unknown material refuses, floors/health
  assumptions labelled. F6 must not reuse this as engineering; may show beside, labelled.

### Domain actions conkay_design.inhabit.*
- `inhabit.manifest` {designId saved | ir | artifact}: saved row owner-loaded
  (`loadRow(db,designId,actor)`), solve snapshot, GLB persisted signed-in, artifact
  stored ownerId=me. Anonymous ir/artifact runs allowed, not persisted, labelled.
- `inhabit.spawn` {artifact|artifactId,worldId,position}: signed-in, stored artifact
  owner mismatch → not_found, spawn + putArtifact buildingId.
- `inhabit.get/list`: signed-in, owner mismatch not_found, list strips ir.
- **GAP: `inhabit.edit` and `inhabit.stress` take client-supplied artifact, no signed-in
  or owner check** (`_ctx` unused). F6 actions must not copy this shape: load stored
  artifact/design server-side by id, owner-check, never trust client verdict/artifact.
  Fixing edit/stress ownership is in-scope F6 hardening if touched, else named.
- No load-scenario, result-persistence, or world-physics setting exists today.

### BuildingRenderer3D.tsx
- `BuildingDTU.conkay{designId,artifactId,revision,manifestHash,
  engineeringVerdictStatus,verdictLabel,glbUrl,glbMetersPerUnit}` GLB outranks
  archetype, true scale, load failure envelope-box fallback labelled userData.
- `ValidationData{buildingId,stressRatio,elementStress[{elementId,type,stress}],
  hasFailure,failureType}` + viewMode normal|stress_heatmap|validation, stress colour
  ramp, emissive pulse >1.0. **No collapse animation, no per-part GLB node targeting
  contract verified** — F6 adds animation layer keyed by failed part id; verify GLB node
  names == design node ids at build step zero, else highlight by envelope region +
  named part label, never pretend part-level precision that isn't there.

### Load cases + margins (engineering substrate)
- Frame: `props.frameModel{loadCases:[{id,nodal:[{node,F:[Fx,Fy,Fz],M?}],
  udl:[{member,w:[wx,wy,wz]}]}]}`, z up, weight F=[0,0,"-490 N"], mass×9.81.
- Beam/plate/joint: top-level `loadCases:[{id,loads:[{target,pointLoad,compression|
  shear,tension,moment}]}]` quantities with units.
- `size.js evaluate` margins: per solver run `margins[{check,demand,capacity}]`,
  utilization=demand/capacity, failing = demand>capacity or FAIL without margin
  (utilization Infinity, warnings as check text). **Closeness = max utilization;
  failing part = target of highest-utilization failing margin.** F6 result builder
  reuses this derivation, does not invent a second one. Demand/capacity units travel
  with margin where solver provides; label basis per check.

## Load mapping design (people / cart / wind)

Person picks one understandable load; numbers shown before running, stored with result.
All values labelled assumptions, Claude judges strength adequacy per load (seam).

| Scenario | Stated inputs (shown) | Engineering load derived |
|---|---|---|
| People standing | N people × 80 kg/person labelled assumption | total weight N×80×9.81 N vertical |
| Cart crossing | cart+load 500 kg labelled assumption, at midspan worst position stated | 500×9.81=4,905 N vertical point load |
| Wind | 20 m/s labelled, air 1.225 kg/m³ | q=½ρv²=245 Pa × exposed envelope area (width×height from manifest) horizontal |

Targeting problem (honest): generic design has no "deck". Derived-IR copy adds one
load case; target discovery order: (1) frameModel longest horizontal member → UDL
total/length for people, nodal midspan-equivalent for cart (split to end nodes labelled),
wind UDL horizontal on windward members if identifiable; (2) beam/plate node →
pointLoad target; (3) joint → shear/tension only if direction maps honestly.
No identifiable load path → **NOT_COMPUTED named "couldn't check: no deck/member to
put this load on"**, never force a target. Original design IR never mutated; derived
copy + added load case stored in result inputs for reproducibility. Existing design
loads stay (scenario is additional, stated on screen) — Claude seam: combination rules.

## Result states + animation design

- **Holds (PASS/WARN):** standing, closeness shown "closest check used X% of its
  capacity (check, part)" from max utilization; WARN reasons verbatim. No collapse,
  no sway-as-evidence. Optional gentle load markers (people/cart silhouettes, wind
  arrows) labelled illustrative.
- **Fails (FAIL):** collapse animation starts at named failing part (highest
  utilization failing margin target): highlight part + label "failed first: <part> —
  <check> demand vs capacity", then adjacent parts, then fall. Timeline client-only,
  deterministic, replay button, reduced-motion = static failed state + label.
  Copy: "Animation shows the engineering result; it is not a physics simulation."
- **Not checked / couldn't (NOT_COMPUTED/ERROR/unverified/no load path):** neither
  animation, grey/hatched badge "Not checked — <reason>", Improve/Check buttons.
  Existing manifest refusal already blocks spawn unverified; F6 placement of an
  unchecked design for inspection must not wear a result — decide at build: either
  refuse placement until checked (simpler, prompt-consistent) or place badge-only.
  Recommend refuse-with-reason + one-press Check, named in handoff.
- Game-load stress receipt, if shown, separate panel GAME-LOAD label, never same badge.

## Improve-it + persistence (migration 560)

- Improve opens same design in ConKay (existing design route/link with designId).
  New version = F2-style copy or edit revision; spawn new revision updates same
  building row (spawn.js) and **clears old result**: result keyed
  (owner,designId,revision,manifestHash,scenario,inputsHash); revision/hash mismatch
  on read → result state "not checked for this version", old result history-only
  labelled superseded, never shown current.
- Migration 560 (recheck free at F6 start; 555-557 taken sweep, 558/559 F4/F5):
  `conkay_world_physics_results` id, owner_id, design_id, revision, manifest_hash,
  world_id, building_id, scenario, inputs_json, status
  (holds|fails|not_checked|couldnt), closeness_utilization, failing_part,
  failing_check, demand, capacity, verdict_json, checked_at, idempotency_key unique
  per owner. Reload reads row, **does not re-run** (pin solver call count).
- Setting: none exists. Add server-enforced `CONCORD_WORLD_REAL_PHYSICS` env default
  OFF (prompt: switched off behind one setting) + client config mirror for UI hiding;
  server refuses actions when off regardless client. Name in handoff, .env.example.
- Actions (button+Kay same, owner server-side): `inhabit.physics-check`
  {designId,worldId,scenario,inputs} ask-first? No equipment/money/contact — no
  ask-first, but Kay wording seam Claude. `inhabit.physics-result` {designId,worldId}
  read-only reload. Placement reuses inhabit.spawn owner path.

## Pins (fail-before/pass-after)

1. Failing part shown == check-named highest-utilization failing target; animation
   start part id == result failing_part (frontend pin).
2. Design edit/new revision clears current result; old labelled superseded.
3. Other account cannot place/change/load/check/read result (not_found), incl.
   client-supplied artifact/verdict forgery refused — server loads own record.
4. Reload same result, solver not re-run (call-count/spy), inputs identical.
5. People/cart/wind numbers exact derived loads in derived IR + shown inputs;
   original IR byte-identical.
6. Not-checked/couldnt/no-load-path: no holds/fails animation state, reason named.
7. Holds closeness = max utilization recomputed from margins; FAIL demand>capacity.
8. Setting off: actions refuse server-side, UI hidden; game-load label separation
   grep + receipt unchanged.
9. Double-press check idempotent one row; concurrent check one result.
10. Migration 560 partial/dup shapes repair-or-fail-closed (F2/F3 class).

## Walk outline

TEST bridge design pass + weakened fail variant labelled TEST: place real size world,
people load holds closeness, cart fails collapse starts named part replay, wind,
not-checked badge neither, Improve edit clears result recheck, other account refused,
reload same result, setting off hidden/refused, desktop 1440 + fresh 390 screenshots
webp. No real-player harm surface walked — Claude seam.

## Claude seams

Which checks strong enough per load + load-combination/targeting adequacy; other
players hurt/losing things; collapse realism/art direction; agent plan wording;
unchecked-placement policy if builder chose refuse; GLB part-node naming if absent.
Builder wires honestly-labelled loads + named failure only.
