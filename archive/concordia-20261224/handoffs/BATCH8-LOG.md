# Concordia Batch 8 log — Hub metro + districts (20)

LOCAL HELD on local/concordia-b1-held-20261224, stacked on B7 head
444ee7706d. Main 854033d3a8 at start AND end (ls-remote both,
unmoved, no rebase). B8 head 9fc084780d. 20 commits, one per
ticket. Diff 123 files +2881/-0 (no deletions). Patch:
concordia-batch8.patch (444ee7706d..9fc084780d). Generator:
gen_b8.py. No push/PR/merge/deploy/live DB/money/external/spend.
CC record-only; Sparks never charged. No scenes/prefabs/baked/
shots; editor 56 remain Ramaj's seat.

| Ticket | SHA | Result | Pin | Notes |
|---|---|---|---|---|
| CP-06 | a403d3470d | done-headless | 4/4 | Placement table over real 125 models/organic manifest rows; arch35+env40+flora29=104 ruled, mon12+faun9=21 reasoned, reconciles CP06 census exactly; deterministic stem-seed slots; licence carried, blocked never ruled; no placed-scene claim |
| CP-08 | 001bae6faf | done-headless | 3/3 | 796 real hubkit rows classified by ordered token rules, rule recorded, unknowns listed; licence 795 tradeable+1 in_game_only preserved; blocked stays blocked |
| WF-W02 | 2d39b5d9e7 | done-headless | 4/4 | Metro derived from real city-layout.json (6 districts/60 buildings/3 pads); centroids + nearest-neighbour district graph; validation refs/finite/connected; WF-02 editor labelled, no scene |
| WF-W11 | b80785f0b2 | done-headless | 4/4 | Dijkstra over derived graph; wayposts 6 centroids+3 pads; travel time estimate at tuning-pending 5 m/s, labelled |
| WF-12 | dfca80fd93 | done-headless | 4/4 | Gate state machine; destinations = hub+9 canon meta.json world_ids pinned to files; Sere needs caller-supplied waystone attunement; stage-progress only, no fabricated % |
| WF-W30 | e75f1ad6f1 | done-headless | 3/3 | TravelBook discovered-only; undiscovered no entry/name/count; TEST in-memory store, persistence caller-side |
| CP-W03 | 0016cdd889 | done-headless | 3/3 | 15 anchors = market6+plaza9 real buildings; record-only assignment vs CI-03/CI-04 flags, moneyMoved 0, double-booking refused |
| CP-W04 | 8e211751e3 | done-headless | 3/3 | Academy13+observatory11 service registry; status from real backing; service-well not-configured honest; editor look labelled |
| CP-W05 | 4ad8f746bb | done-headless | 2/2 | Industrial16+riverside5+pads3=24 anchors; forge=service-forge cf.gear.forgePanel; Creative bench=station-workshop non-physics CI-08 label; warehouse not-configured |
| CP-W06 | 1608353afb | done-headless | 4/4 | 3 real zones.json zones; hub combat refusal default, lifted only ring/verge; MA-10 gore suppressed every zone; district derivation labelled |
| CP-W07 | c6b684cd93 | done-headless | 2/2 | 4 derived towns cover 6 districts/60 buildings once; roles from concepts verbatim; settlement coverage vs SETTLEMENT_COMPOSITION; no canon town names fabricated. Pin caught invented "laborer" role — mapping fixed, not test |
| AU-W31 | c2c36146bc | done-headless | 4/4 | Bounds from 63 real layout positions; project/unproject round-trip; undiscovered gates no marker; minimap clamp+bearing |
| AR-12 | 24b2c83edc | done-headless | 4/4 | One resolver over 25,823 rows; resolved 12,830 / blocked refused 12,993 reconciles; hubkit→CP-08, organic→CP-06; missing = honest, no fallback |
| AN-02 | 4e40ff8ee1 | done-headless | 3/3 | 108 Mixamo characters metadata-only; archetype rules named, unassigned listed not forced; in_game_only all; guid-null import state honest; raw never committed |
| AN-09 | b6b80bdb58 | done-headless | 3/3 | 18 emotes→real clips verified in 110-clip manifest; hug/fist-bump/high-five gaps named; cooldown tuning-pending; MA-08 block/mute recipient filter |
| PF-06 | 98cb0db228 | done-headless | 4/4 | Budget from real baseline/addressables records vs PF-02 caps; included 4,431,492,371 B exceeds 80 MiB cap >50x computed; heap NOT MEASURED |
| PF-04 | 415233b3ec | done-headless | 3/3 | WebGPU detection/fallback injected-env; adapter failure→Q-Web2 never throws; perf NOT MEASURED; editor/runner labelled |
| PF-05 | 074c3afc42 | done-headless | 4/4 | COOP/COEP header config flag-gated (off = {} legacy); SAB detection single-thread fallback; deploy wiring gated, pinned absent from server/server.js |
| PF-P08 | 2c616f3a91 | done-headless | 3/3 | Scene-text renderer/mesh-GUID analysis; runs over real .unity files in tree (their counts, honest zero if empty) + labelled TEST text math; savings estimate labelled; editor labelled |
| PF-P09 | 9fc084780d | done-headless | 3/3 | LOD tiers from PF-02 radii (pin re-reads QualityProfiles.cs); Ultra maxSkinned null honest; nearest-first cap, culled named; job clips real, blacksmith/miner/guard gaps |

## Proof

- B8 pins 67/67; checkpoints at 5/10/15/20 (pins+hello) all rc0.
- Full run pins+hello+regressions 90/90 (hello-flags 3,
  unity-canon-hub-layout 2, MA-08, MA-10, PF-02, CI-08, SY-G09).
- Flags: 20 new all default OFF; parity script-verified hello JS
  == C# defaults == hello-test expected at 111 flags, only
  cf.anim.locomotionPolish + cf.net.livingHub true. New:
  cf.hub.{organicPlacement,hubkitFamilies,metro,crownRoads,
  gateTransition,travelBook,marketPlaza,academyObservatory,
  industrialDistricts,zones,towns,worldMap},
  cf.assets.familyResolver, cf.anim.{npcBodies,emotes},
  cf.perf.{heapDownloadBudget,webgpuSpike,threadsSpike,
  rendererReduction,skinnedLod}.
- Fail-before byte-copy 3/3 (CP-06/WF-12/PF-05 lib removed →
  pin rc1; restored sha256-identical → rc0). No stash used.
- C# structural only: 41 .cs brace-balanced, 40 new .meta guids
  unique; EditMode proof-blocked-runner.
- Two pins caught real defects during build, fixed in code not
  tests: CP-W07 invented "laborer" settlement role; PF-05 pin
  path corrected to server/server.js after verifying COEP absent
  there (grep count 0).
- server/node_modules symlink used for tests only, never staged
  (explicit adds; generator asserts), removed at close.

## Gates carried (none block B9 headless build)

- Editor (Ramaj, 56): WF-02 world-cells/placement, district
  looks (CP-W04/W05), road geometry, map look, renderer
  instancing application, AN-02 body import/look.
- Runner: EditMode suite; PF-01 heap/fps measurement; PF-04
  real-device WebGPU; PF-05 deploy decision for COOP/COEP.
- Decisions/data: canon Hub town names (none in tree — derived
  grouping until named), Sere waystone attunement source system,
  TravelBook persistence table, tuning-pending numbers (road
  speed 5 m/s, emote cooldown 2 s), Q11/P0-14/money-on carried.
