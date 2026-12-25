# Concordia Batch 9 handoff — in-world economy/housing/lens (18)

LOCAL HELD on local/concordia-b1-held-20261224. No push/PR/merge/
deploy/live DB/money/external/spend. CC record-only, ccMoved 0
pinned; Sparks gameplay only via currency.js, TEST DB only.

- Base: B8 head 9fc084780d on main 854033d3a8. Main start AND end
  854033d3a8 (ls-remote verified both, unmoved, no rebase).
  B9 head 1abe6bcbe9 (18 commits, one per ticket).
- Patch: concordia-batch9.patch (9fc084780d..1abe6bcbe9). Log:
  BATCH9-LOG.md. Status: BATCHES-status.csv batch-9 rows
  done-headless with SHAs. Generator: gen_b9.py (+ gen_b9_t*.py).
- Diff: 111 files +2862/-0, 0 deletions. New server libs
  concordia-{wound-states,world-market-sparks,services-sparks,
  world-market-screen,dual-wallet-hud,dtu-world-objects,
  evo-asset-provenance,spellbook-dtu,housing,lens-districts,
  caravan-trade-hud,standing-panel,reputation-effects,skill-sheet,
  progression-presentation,ui-sounds,subtitles-text-scale,
  reduced-motion-audit}.js; pins + C# mirror/EditMode/meta each.
- Flags: 18 new, all default OFF; parity script-verified hello JS
  == C# defaults == hello-test expected at 129 flags, only
  locomotionPolish/livingHub true.
- Grounding: prices only from real world_market listings (fallback
  refused); repair cost = gear-durability derivation; 70 canon
  countries/9 worlds counted; 272 registry lens ids, 19/20 portals
  valid (architecture refused, named); Crown Roads route 369m over
  real layout; Resources audio = 10 footsteps only, UI cues
  missing-honest; reduced-motion audit 112 libs, 3 compliant,
  0 violations. Honest states: no rent/upkeep system exists (none
  invented), missing balances/scores null-labelled, tuning-pending
  wound/reputation/subtitle numbers labelled proposals.
- Audit finding carried: live routes/worlds.js world-market trade
  still settles legacy concordia_credits; CI-02 Sparks path is
  flag-gated beside it, route wiring caller-side. Flag off =
  legacy byte-unchanged.
- Proof: B9 pins+hello 65/65, checkpoints 5/10/15/18 rc0,
  fail-before byte-copy 3/3 rc1→rc0 sha-identical; C# structural
  (37 .cs balanced, 36 meta guids unique), EditMode
  proof-blocked-runner; editor/runner looks labelled per ticket.

## Gates carried (none block B10 headless build)

- Ramaj/decision: Q11 gore default, money-on, P0-14, canon town
  names, COOP/COEP. Editor (56, Ramaj): SY-G02 look, placement,
  sheet/subtitle/wound looks. Runner: EditMode, HUD/audio render,
  PF-01. Caller-side: CI-02 route wiring, housing writes, vendor
  reputation application, architecture lens reconciliation.
  Missing: UI/combat audio assets. Tuning-pending named in log.

## B10 readiness

Ready to stack on 1abe6bcbe9. Re-verify ls-remote at B10 start;
if main moved, rebase conflict-free + rerun pins or stay named.
B10 = adventure depth in Hub + creature/interior foundations
(20, AD-A08 first per BATCHES.csv). Economy/housing/lens/
standing/audio spines now exist behind flags for B10 consumers.
