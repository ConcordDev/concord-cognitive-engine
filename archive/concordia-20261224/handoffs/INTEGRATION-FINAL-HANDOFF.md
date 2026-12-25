# Concordia integration pass — FINAL handoff (Phases 0–6, local held)

Head `6b6eccecf4` on branch `local/concordia-b1-held-20261224`, worktree
`~/workspace/concordia-b1/wt`. Merge-base = live main `854033d3a8`
(ls-remote re-verified at Phase 6 end; main unmoved through the whole
pass, so overlap/conflict prediction vs main = zero files). Tree clean.
Nothing pushed, no PR, no merge, no deploy, no live DB, no spend.
Money off / CC record-only / gore default off throughout.

**Claim, plainly:** top-notch *headless* is the claim — every orphan is
wired or explicitly classified, every number below was recomputed at
source in Phase 6, and the invariants are pinned. This is **not**
proven live: C# has never compiled here, EditMode/PlayMode have never
run, the editor-56 are untouched, and no flag has been enabled for a
real player. Ready for independent re-audit is the claim; do not
self-certify beyond this evidence.

## Orphans before/after (recomputed Phase 6)

Method, stated: server = import graph (import/require/dynamic-import
specifiers) over production server code (`server/**` excl. tests);
C# = filename-stem class name referenced by non-test C#. Phase 0 used a
mention basis for server; Phase 6's stricter import basis found 3
modules Phase 0 missed (below) — named, not smoothed.

| | At `fbd1ae2b93` (pre-integration) | Now (`6b6eccecf4`) | Unexplained |
|---|---|---|---|
| Server `server/lib` added modules | 203 added, 141 mention-orphans (= inventory set exact) / 144 import-orphans | 210 added (203 + consumer/index/phase1–4 adapters/threads-measurement); 220 `concordia-*.js` total in lib | **0** |
| Server import-orphans now | — | **19 named**: 13 library + 2 test-only + PF-05 measurement + 3 mature-presentation | 0 |
| C# Aura added classes | 230 added, 183 orphans (= inventory set exact) | 235 added (230 + 5 composition files), **0 orphans** | **0** |

Server orphan classification (consumer + reason for the 15 inventory
rows in `docs/concordia/INTEGRATION-INVENTORY.csv`; all 19 pinned exact
in `scripts/concordia/integration-phase6.test.mjs`):

- Library-by-design 14 total, 13 orphan: anim-validation (AN-F24,
  CI/EditMode validation job), tunya-slice-verify (SY-03, CI/runner
  verification), heap-download-budget (PF-06, build/download gate),
  renderer-reduction (PF-P08, editor/perf analysis), webgpu-spike
  (PF-04, renderer boot diagnostics), creature-rig-audit (AN-06,
  editor retarget), prim-replacement (AR-14, editor art pass),
  legacy-ring-retirement (WF-13, editor/world migration),
  music-sourcing (AU-01, audio import after Q20 decision),
  rating-self-assessment (MA-09, ship/rating review),
  vehicle-mesh-pipeline (SY-06, asset import), gate6-checklist
  (GATE-6 review, gate NOT claimed), cloud-streaming-spike (PF-08,
  Q17 decision brief). The 14th, threads-spike (PF-05), is **not**
  orphan: imported by the PF-05 measurement module — its only importer,
  pinned exact.
- Test-only 2: load-bots (MU-01 local harness, capacity not claimed),
  two-client-test (MU-M10 harness, Unity leg proof-blocked-runner).
- PF-05 measurement 1: concordia-threads-measurement (local TEST,
  header gate default OFF emits nothing, deploy decision owed).
- **Phase 6 finding — mature-presentation 3:** creature-gore (MA-07,
  B10), wound-states (MA-03, B9), mature-notice (MA-11, B5) were
  referenced only as source strings inside rating-self-assessment, so
  Phase 0's mention method counted them wired. They are pure
  presentation logic the client renders (their C# mirrors are
  descriptor-wired; gore defaults off pending Q11; server dispatch is
  not their consumer). Now explicitly classified + safest-default
  behaviour pinned (gore off/fade incl. hub zone, wound posture-only,
  notice never shown ineligible/flag-off). If a future pass wants them
  in the consumer catalog, that is a deliberate +3 catalog change, not
  a silent one.

Catalog = **125 systems** (Phase1 37 + Phase2 22 + Phase3 55 + Phase4
11), unique ids, unique flags. C# descriptors = **183** (62+31+70+20;
169 wire probes invoking behaviour beyond typeof + 14 library listed
`Library=true`, never probed as gameplay), class set exactly equal to
the inventory C# set, no duplicates across phases.

## Wiring rate per batch (module-reference rate, inventory rows)

Before = referenced at `fbd1ae2b93` (0 by construction — these rows
*are* the orphan inventory; double-check's commit method found
production-wiring in B4 5/20, B5 2/20, B6–B16 ~0/163 commits). After =
import-referenced (server) / descriptor-referenced (C#) now. Server
remainders are exactly the library/test rows above; C# library rows
are descriptor-listed, so C# closes 183/183.

| Batch | Server | C# | Combined |
|---|---|---|---|
| B2 | 0/0 → 0/0 | 0/2 → 2/2 | 0/2 → 2/2 |
| B3 | 0/0 → 0/0 | 0/1 → 1/1 | 0/1 → 1/1 |
| B4 | 0/1 → 1/1 | 0/13 → 13/13 | 0/14 → 14/14 |
| B5 | 0/12 → 12/12 | 0/17 → 17/17 | 0/29 → 29/29 |
| B6 | 0/14 → 14/14 | 0/11 → 11/11 | 0/25 → 25/25 |
| B7 | 0/12 → 10/12 | 0/18 → 18/18 | 0/30 → 28/30 |
| B8 | 0/11 → 8/11 | 0/16 → 16/16 | 0/27 → 24/27 |
| B9 | 0/15 → 15/15 | 0/15 → 15/15 | 0/30 → 30/30 |
| B10 | 0/16 → 15/16 | 0/20 → 20/20 | 0/36 → 35/36 |
| B11 | 0/9 → 9/9 | 0/13 → 13/13 | 0/22 → 22/22 |
| B12 | 0/9 → 8/9 | 0/10 → 10/10 | 0/19 → 18/19 |
| B13 | 0/10 → 10/10 | 0/12 → 12/12 | 0/22 → 22/22 |
| B14 | 0/17 → 13/17 | 0/15 → 15/15 | 0/32 → 28/32 |
| B15 | 0/9 → 6/9 | 0/13 → 13/13 | 0/22 → 19/22 |
| B16 | 0/6 → 5/6 | 0/7 → 7/7 | 0/13 → 12/13 |

Combined 309/324 inventory rows referenced; the 15 unreferenced are
13 library + 2 test-only, each named above. (Plus, outside the
inventory: PF-05 measurement + 3 mature-presentation = 19 server
import-orphans total, all classified.)

## C# structural sweep (Phase 6, all changed .cs)

Changed vs merge-base: **488 .cs** (471 added + 17 modified; 483 was
the pre-integration count, +5 composition files). Results:

- Duplicate top-level type names: 5 names, **0 defects** —
  AnimationVerbCatalog (3 files) and ConcordiaAuraComposition
  (5 files) are `partial`; DungeonHold (`Concordia` vs
  `Concordia.Aura`), RemotePlayers (`Concordia` vs `Concordia.Aura`),
  VehiclePersistenceRecord (`Concordia.GameplayCore.Persistence` vs
  `Concordia.Vehicles`, pre-existing) are distinct fully-qualified
  names. No file usings both namespaces and references either
  ambiguous name unqualified (checked).
- Missing referenced types: in the 471 added .cs, type-position
  references (typeof/new/static-access) undefined in-tree = only
  namespace segments (Concordia/Aura/System) + 3 member names
  (ByName/Clips/Map, verified field declarations). **0 missing Aura
  types.** In modified pre-existing files, ConversationCapabilities/
  ConversationEvent/ConversationResponsePart (ConcordiaGame.cs) are
  undefined in-tree but pre-date the stack (present at merge-base;
  stack added +8 lines to that file) — external/Convai-side types,
  named for the runner session, not invented here.
- Namespace/using sanity: Aura files `Concordia.Aura`, tests
  `Concordia.Tests`; usings are BCL/UnityEngine/NUnit + in-tree
  namespaces only. 2 no-namespace files are pre-existing Editor
  one-shots, untouched.
- Brace balance: lexer scan (strings/comments/char literals handled)
  clean on all 488 changed and all 688 .cs in apps. (Crude scans flag
  interpolated-string false positives; the lexer result is the basis.)
- .meta: 500 added, GUIDs unique; all 1,178 .meta in apps, 1,178
  unique GUIDs, **0 collisions**; every added .cs has a .meta, no
  orphan .cs.meta.
- Partial AddPhase1–4: implementations present in Phase1–4 files,
  declarations + calls in core `All()`, RefreshPanelsOnHello declared
  in core / implemented Phase2 / called from OnHello. Descriptor flag
  constants all exist in ConcordiaFlags. D() helper defined Phase1.
- **No compile claim.** Runner/EditMode session still owed before
  merging C#-heavy batches; first compile will likely find something
  structural sweeps cannot.

## Flag parity / defaults (re-extracted Phase 6)

JS hello flags (`getConcordiaHelloFlags` / CONCORDIA_HELLO_FLAGS) =
**229**; C# ConcordiaFlags constants = **229**; C# Defaults = **229**;
env mappings (FLAG_ENV) = **229**, env names unique. Parity mismatches:
**0** in every direction. Default-true, both sides, exactly:
`cf.anim.locomotionPolish`, `cf.net.livingHub`. All 125 catalog flags
present in hello + env, none default-on. Mature/gore flags
(cf.mature, .creatureGore, .woundStates, .notice, .ragdolls) default
off, pinned. No parity fixes needed in Phase 6.

## Pin-strength audit

Audited 262 pin files (261 scripts/concordia + consumer server test),
4,502 assert calls. Tautologies (`assert.ok(true)`, `assert.equal(x,x)`):
**0**. typeof-only asserts: 0 as sole evidence — the integration pins'
typeof checks are anti-typeof-only guards requiring probe invocation
beyond typeof. Weak-flagged 2, both structural-by-design and stated on
their face, listed as remainder not upgraded (no headless behaviour
exists to assert): `l1.test.mjs` (P0-09 docs-slice presence/text-only/
tool-parse) and `l3.test.mjs` (P0-11 file presence + HUD flag-gate
shape; compile/EditMode is its named remainder). Upgraded in Phase 6:
0 existing pins; instead the new `integration-phase6.test.mjs` (7/7)
pins the sweep invariants behaviourally/structurally as above.
Median pin = 15 asserts; integration pins 51–186 asserts each.

## Greps (added lines since `fbd1ae2b93` AND cumulative vs merge-base)

- Secrets: since fbd 0 hits. Cumulative 10 pattern hits, all false
  positives (quest prose "held the secret", "no signing secrets are
  wired" CI comments + a pin asserting their absence, `url.password`
  guard, `../etc/passwd` test fixture, `password_hash` column name).
  No credential-shaped values.
- Binary files: 0 (numstat). Asset extensions
  (.fbx/.png/.unity/.prefab/.glb/…): 0. Mixamo paths: 10, all
  manifests/docs/scripts/editor-batch code — no raw Mixamo assets.
- Money: no reachable `ccMoved`/`moneyMoved` > 0, no payout/charge/
  Stripe/transfer calls in added server lines; every literal is 0
  (117 ccMoved/moneyMoved mentions cumulative, all record-only/refusal
  assertions). Sole nonzero literal `ccMoved: 5` is the consumer
  test's fake module proving the money guard blocks it. Pinned in
  Phase 6 pin over all of server/lib.
- Hardcoded node_modules paths in pins: **0** (double-check's 14
  files fixed Phase 0 via test-deps.mjs; sole remaining mention is
  the helper's prose comment, named exception, pinned).
- Deletions: 0 since fbd, 0 cumulative.

## Full suites (exact, Phase 6 rerun)

Method: temporary `server/node_modules` symlink →
`~/workspace/restaurant-build/wt/server/node_modules` (sparse wt has
no deps), removed after; tree clean. Same disclosed method as
Phases 1–5 and the double-check.

- Scripts: `node --test scripts/concordia/*.test.mjs` (262 files) =
  **916 pass / 3 fail / 919 tests**, 39s. The 3 failures are the same
  P0-29 freeze tests failing on sparse-missing R3F/Godot trees
  (`apps/concordia-living-world/src` ENOENT) as the baseline — not
  regressions, not smoothed.
- Baseline reconciliation, exact: double-check as-is run was
  819/836 with 17 fails (14 dep-load failures + 3 freeze); with deps
  those 14 files pass 56/56. Now: 819 + 56 (dep files loaded) + 41
  (integration phase1–6 pins: 7+7+7+7+6+7) = 916 pass;
  836 + 42 (56 tests replacing 14 load-failures) + 41 = 919 total.
  Double-check's reported "effective 883/886" is +8/+8 vs this
  arithmetic (875/878) — discrepancy named; either way zero new
  failures and the same 3 freeze failures.
- Server touched suites (double-check's 14 files) + consumer =
  **52/52** (49/49 baseline + 3 consumer), 7s.
- Integration phase1–6 + consumer together = **44/44**.

## Whole-pass summary

- Status ledger: 270 tickets = **217 done-headless / 52
  partial-headless / 1 partial-blocked** (CP-03) after Phase 5 sweep
  (was 259/10/1; 42 relabelled with in-row reasons: content absent
  17, substrate owed 11, decision-gated 9, measurement/gate 5).
  Verified by recount Phase 6. Editor-56 untouched throughout.
- Five not-met outcomes (all partial, headless proof built, gaps
  named): SY-01 content 0/40 recipes, 0/30 gun parts, 0/30 spell
  components; PF-05 local TEST measurement only, browser gain +
  header emission decision owed; WF-08 tile-graph path plaza→edge
  2048m baked:false, no gate node authored, PlayMode bake owed;
  AD-04 8-player TEST bot raid proven through consumer, authored
  raids 2/4; CP-12 bosses bound 2/4, slots 3–4 honest-empty.
- Accessibility (AU-03): violations **4 → 0** (palette player
  #0072B2 3.567:1 → AA derivative #1F8AC0 4.805:1, published
  OKABE_ITO kept verbatim + deviation named; ambient-density
  reduced-motion gate). Presentation checklist proof-blocked-editor.
- Consumer: `concordia:system` gateway + domain dispatch, flag-off
  refusal, auth user forced from ctx, CC/money guard, identity-spoof
  stripping, per-user/world state forgotten on disconnect; C#
  composition consumed on hello + HUD, panels flag-gated post-auth.
- Cumulative diff vs merge-base `854033d3a8`: **1,574 files,
  +58,336/−106**, 296 commits (271 batch + 25 integration).
  Integration-only vs `fbd1ae2b93`: 42 files, +7,974/−23.
  Phase 6: 1 file, +281 (the hardening pin; no code fixes were
  needed — every structural defect hunt came back clean or
  pre-existing-and-named).

## Patches (all in ~/workspace/concordia-b1/)

Batch patches `concordia-batch1..16.patch` (pre-integration, verified
apply-clean by double-check) + integration
`concordia-integration-phase0..6.patch` (phase6 = `1a539c1226..6b6eccecf4`,
15,675 bytes, reverse-apply checked). Phase ranges: P0
fbd1ae2b93..8d2ec7924d, P1 ..9e143e9d70, P2 ..1d84097541, P3
..46b9ca0b56, P4 ..5fc5dcfed8, P5 ..1a539c1226, P6 ..6b6eccecf4.
BATCHES-status.csv lives outside the wt; its Phase 0 hash corrections
+ 23 rebuilt rows and Phase 5 relabels are described in the phase
handoffs, not in any patch.

## Landing recommendation

Cadence: one PR per batch/phase, 3–4 open at a time, next after a
merge — Claude lands, Ramaj merges (GitHub clicks his). Suggested
order: B1–B3 (real wiring) → integration Phase 0–1 (consumer +
combat/gear/quest) → B4–B7 with Phase 1 already stacked → Phase 2 →
B8–B9 → Phase 3 → B10–B14 → Phase 4 → B15–B16 → Phase 5 → Phase 6
pin last (it pins the final state; land it with or after Phase 5).
Simpler equivalent: land the stack as sequential ranges from the
patches above in commit order; every range sits directly on current
main today with zero overlap, so no rebase is owed unless main moves.
PR descriptions must say flag-off library + consumer wiring, partials
partial (217/52/1), GATE-6 not claimed, money off, price-0 publish
behaviour change named (standing rule, unflagged, pinned).
**Before merging C#-heavy ranges: one runner/EditMode session.**
Compile breaks, if any, fix on the branch, not on main.

## Remaining proof-blocked / owed, grouped

- **Runner/editor:** C# compile + 232 EditMode tests never executed;
  PlayMode (WF-08 plaza walk, combat feel, presentation checklist);
  editor-56 tickets untouched by design; PF-05 browser gain/embed
  measurement; two-client Unity leg; load-bot capacity.
- **Content authoring:** SY-01 recipes/parts/components (0/40/30/30),
  raids/dungeons 2 of 4 / 2 of ~35, companions 0 markers, locales 0
  supplied (210 missing named), CP-03 Grok slices absent, ambient
  beds 10/10 missing, vehicle/creature meshes missing, road
  connectivity (105 unreachable pairs), hub→Sere bridge, gate node.
- **Substrates owed:** server-truth producers (presence/detection/
  craft-event/wave-event/attunement), party record, DB persistence
  adapters (safety store, party-dungeon shared instance), anti-cheat
  enforce config/token issuance, PF-05 header emission wiring.
- **Decisions (Ramaj):** flag enablement, money-live, gore Q11,
  Q2 store home, Q8 Meshy licence, Q12a WorldLaw, Q14 Tide land,
  Q17 cloud streaming, Q20 music sourcing, GATE-6 judgement,
  signing Q19. None taken in this pass.

## Caveats

- Status CSV: Phase 0 corrected 92 stale B1–B5 hashes and rebuilt 23
  B15/B16 rows after a truncated write in that pass (labelled in-row,
  classes from double-check); Phase 5 relabelled 42. The CSV is
  outside the wt and outside every patch — landing must carry it
  separately or regenerate from commit subjects.
- Deps-symlink test method (above): suite counts are with sibling
  node_modules; a full checkout after `cd server && npm i` should
  reproduce, but that exact environment was not run here.
- Library/test orphans are explained, not wired: 19 server modules
  have no runtime consumer by design/classification. "0 unexplained"
  ≠ "everything runs in game" — flag-off systems also do not run
  until Ramaj enables flags, and client presentation adoption
  (HUD/player rendering per system) beyond composition descriptors +
  vendor/storefront panels remains future work.
- Baseline "883/886 effective" discrepancy (+8) named in suites
  section; Phase 6 counts are from direct full runs.
- Server added-module total is 203 at fbd (double-check said 202;
  orphan count 141 reconciles exact either way — the extra module
  was already referenced). C# Aura added is 230 at fbd
  (double-check said 231 classes; orphan 183 reconciles exact).
