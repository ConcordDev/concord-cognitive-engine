# Concordia Batch 8 handoff — Hub metro + districts (20)

LOCAL HELD on local/concordia-b1-held-20261224. No push/PR/merge/
deploy/live DB/money/external/spend. CC record-only; Sparks never
charged.

- Base: B7 head 444ee7706d on main 854033d3a8. Main start AND end
  854033d3a8 (ls-remote verified both, unmoved, no rebase).
  B8 head 9fc084780d (20 commits, one per ticket).
- Patch: concordia-batch8.patch (444ee7706d..9fc084780d). Log:
  BATCH8-LOG.md. Status: BATCHES-status.csv batch-8 rows
  done-headless with SHAs. Generator: gen_b8.py (+ gen_b8_t*.py
  ticket chunks it was assembled from).
- Diff: 123 files +2881/-0, no deletions. New server libs
  concordia-{organic-placement,hubkit-families,hub-metro,
  crown-roads,gate-transition,travel-book,market-plaza-anchors,
  academy-observatory,industrial-districts,hub-zones,hub-towns,
  world-map,family-resolver,npc-bodies,emotes,
  heap-download-budget,webgpu-spike,threads-spike,
  renderer-reduction,skinned-lod}.js; pins
  scripts/concordia/{ticket}-{slug}.test.mjs; C# mirror +
  EditMode test + .meta per ticket.
- Flags: 20 new, all default OFF; parity script-verified hello JS
  == C# defaults == hello-test expected at 111 flags, only
  locomotionPolish/livingHub true.
- Grounding: every count derives from a real record — 125
  organics (104 ruled+21 reasoned = CP06 census), 796 HubKit
  rows, city-layout.json 6 districts/60 buildings/3 pads,
  zones.json 3 zones, canon meta.json 9 worlds + hub, 25,823-row
  catalog census (12,830 resolved / 12,993 blocked refused), 108
  Mixamo characters / 110 clips metadata-only, budget records
  vs PF-02 caps. Honest states named: not-configured services
  (service-well, service-warehouse), undiscovered gates hidden,
  heap/perf NOT MEASURED, Ultra maxSkinned null, emote/job-clip
  gaps, derived (not canon) town grouping, estimates labelled
  (travel time, draw-call savings).
- Proof: B8 pins 67/67, checkpoints 5/10/15/20 rc0, full
  pins+hello+regressions 90/90; fail-before byte-copy 3/3
  rc1→rc0 sha-identical; C# structural (41 .cs balanced, 40 meta
  guids unique), EditMode proof-blocked-runner; editor looks/
  placement/geometry proof-blocked-editor (WF-02 etc).

## Gates carried (none block B9 headless build)

- Ramaj/decision: canon Hub town names, COOP/COEP deploy
  decision, Q11 gore default, P0-14, money-on. Editor (56,
  Ramaj): WF-02 world-cells, district looks, road geometry, map
  look, instancing application, NPC body import. Runner:
  EditMode, PF-01 measurement, WebGPU device check. Data gaps
  named: Sere attunement source, TravelBook persistence,
  tuning-pending road speed/emote cooldown.

## B9 readiness

Ready to stack on 9fc084780d. Re-verify ls-remote at B9 start;
if main moved, rebase conflict-free + rerun pins or stay named.
B9 = Concord in-world economy/housing/lens districts (18, MA-03
first per BATCH-SEQUENCE). Hub metro/district/zone/map/resolver
spines now exist behind flags for B9 consumers; gateway wiring
for the new registries (anchors, travel book, gate transition
into world-travel) is caller-side next step, flag-gated.
