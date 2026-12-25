# Batch 3 handoff — M1 foundation (20 tickets), LOCAL HELD

For Claude to land in cadence (one app/PR shape is Ramaj/Claude's call;
this stack is 20 one-ticket commits and can split anywhere).

- Prior head (B2): 83fc065c71. **B3 head: 0244b60479.**
  Base main db4f5c9921, unmoved start/end (ls-remote verified both).
  Branch local/concordia-b1-held-20261224 in ~/workspace/concordia-b1/wt.
- Patch: concordia-batch3.patch (format-patch 83fc065c71..0244b60479).
  Per-ticket commits/files/proof/gates: BATCH3-LOG.md.
- Proof: B3 pins 69/69 (scripts/concordia/{wf-01,cp-01,cp-02,cp-03,
  ar-13,ar-cx-01,ar-p15,pf-02,wf-03,wf-04,pf-07,pf-10,mu-03,an-01,
  an-f05,an-f06,an-f07,an-f17,an-f09,pf-01}*.test.mjs), pre-existing
  concordia script suite 73/73, server unity-hello-flags +
  canon-hub-layout + ci-workflow 15/15. No Unity/dotnet on VM: every
  C# compile/EditMode claim proof-blocked-runner (new EditMode:
  WorldNames, QualityProfiles, TerrainTileMath, AddressablesConfig,
  Airborne/Crouch/SwimAnimState, InteractClipMap, ActionClipSync,
  PerfProbe). No binary/LFS/secrets/raw Mixamo in diff.
- Flags shipped default OFF both sides (9): cf.quality.profiles,
  cf.world.cells, cf.world.addressables, cf.anim.jumpFallLand,
  cf.anim.crouch, cf.anim.swim, cf.anim.social, cf.anim.combat,
  cf.perf.probe. Pre-existing trues untouched: cf.anim.locomotionPolish,
  cf.net.livingHub (kill-switch). Money off; nothing money-adjacent.
- Data integrity: CP-01 settlements derived only from Canon countries
  (unknown neighbour named); CP-02 quests byte-copied, drift union/
  named never blind-overwritten; CP-03 slices absent = 0/24 honest;
  clip maps verified against Mixamo manifest, gaps null+named;
  PF-01 no invented measurements; PF-02 estimates labelled, Ultra
  budgets unset; WF-03 sample density set from measured deviation
  vs the real server height function.

## Gates carried (none block B4 headless build)
- CP-03: Grok slice pack absent on VM — Mac seat copy unblocks CP-04/05/11/12.
- Q2 asset store (WF-04/PF-10 live load), Q13 footprints (WF-01),
  Q9 animation source (repair/swim-forward/parry clips), Q12 renames.
- AN-F08 upper-body layer = editor cross-lane for AN-F17/F09 playback.
- PF-01 measurement + AN-01 batchmode run + all EditMode/PlayMode:
  runner/editor seat whenever Ramaj calls them.
- CP-02 human call: hub factions description/rivalries winner;
  tunya countries content backfill (Canon placed anchors kept).
- AR-13 regeneration itself: asset machine; queue + sanity test ready.
- B1/B2 carried gates unchanged (Q5/Q6, L9/L10/L11, money-on, P0-01).

## B4 readiness
Ready to stack on 0244b60479. B4 (M1/M2 feel, perf, combat core A)
deps B1–B3 satisfied headless; cross-lane editor deps AN-03/AN-F08/
AN-F14/AN-F21/AR-W09/GATE-1 labelled per ticket; Ramaj gates Q19
(signing), Q9 (animation source) flag-gated around, decide-no-gate.
