# Concordia Batch 16 log — AAA depth + ship prep (M7/M8) FINAL (8)

LOCAL HELD on local/concordia-b1-held-20261224, stacked on B15
head f363475d4d, main 854033d3a8 verified ls-remote at start
(unmoved, no rebase). No push/PR/merge/deploy/live DB/money/
external/spend. Money off, gore off. Generator gen_b16.py.
node_modules symlink (from b10-chem) used for hello-flags test
only, never staged/committed, removed at end; wt status clean;
main ls-remote end 854033d3a8 unmoved.

Per ticket (one commit each):
1. CP-11 1baf19515c companions content S22 — registry only from
   explicit markers (companion/recruitable/companion_role) in
   real rows: census 137 NPCs / 32 creatures / 60 quests, ZERO
   markers = honest-empty; archetypes counted never promoted;
   dialogue linkage via quest_hooks + AD-A21 panels; CP-03 NOT
   FOUND labelled. cf.content.companionsContent off.
2. CP-12 b363adbd61 raid roster S23 — derived only from real
   boss registry: 2 raids (hollow_warden 18h, tide_colossus
   24h lockouts authored), land unassigned (Q14 named), extra
   slots honest-empty, party size tuning-pending. cf.content.raidRoster off.
3. AD-03 20aa6ae9f2 dungeon roster — 2 authored + 33 gap = ~35
   target reconciles; per-land lists honest-empty (no land
   field), both encounters unassigned, none invented.
   cf.play.dungeonRoster off.
4. AD-04 d2e8ec0036 raids S23 — state machine over CP-12
   roster, MU-M08 scaling (baseHp x healthMul x (1+(party-1)*0.6);
   tide 3-party = 13200 pinned), shared damage cap
   reject-not-clamp, authored lockouts (TEST store labelled),
   loot eligibility record-only ccMoved 0, party bounds
   tuning-pending proposals, abandon no lockout. cf.play.raids off.
5. AD-05 3d28cd279f companions S22 — follow/stay/dismiss +
   AD-A21 dialogue over CP-11 registry; real registry empty so
   recruit honestly refused, TEST registry labelled proves path;
   loyalty event-record only, score tuning-pending
   (npc-relationships is DB NPC-NPC, not player loyalty);
   MA-08 block/mute respected. cf.play.companions off.
6. PF-08 8db5dfc784 cloud streaming spike — decision-brief cost
   model ONLY from docs/DEPLOYMENT_TOPOLOGY.md plan estimates
   labelled (5-15 Mbps/user, ~$8/hr/GPU, handful render vs
   thousands cognition); Q17 undecided, plan recommends no;
   prototypeClaimed/externalCallsMade false, spend $0.
   cf.perf.cloudStreamingSpike off.
7. AU-02 1c54cbdfb8 localization — extraction over real quest
   strings: 210 strings / 60 quests / 0 problems, deterministic
   keys; fallback exact->language->source->key named; missing
   translations + placeholder mismatches named; no fake/
   machine-translated locale (supplied locales only; none
   supplied). Editor proof labelled. cf.ui.localization off.
8. AU-03 fbd1ae2b93 accessibility+presentation — audit over
   AU-P12 subtitles/text-scale, AU-P13 palettes, AU-P14
   reduced-motion. Real findings named: 1 palette violation
   (okabe-ito player #0072B2 ratio 3.57 < WCAG AA 4.5 vs
   #101418; 11/12 role pairs pass), 1 motion violation
   (concordia-ambient-density.js unguarded), subtitle empty-line
   handling named. Settings normalization = in-scope fix path;
   presentation checklist proof-blocked-editor/runner.
   cf.ui.accessibilityAudit off.

Proof:
- B16 pins + hello-flags 36/36; checkpoint 5 pins rc0 (hello
  initially blocked on missing ws, passed 3/3 after symlink),
  checkpoint 8 pins+hello rc0.
- Regressions 32/32 (MU-M08, AD-A21/A22/A29, AU-P12/P13/P14,
  CP-05, MA-08, SY-C34).
- Fail-before byte-copy 3/3 (CP-11, AD-04, AU-02): lib removed
  rc1 -> restored sha256-identical rc0. Never stash.
- Flags: 8 new, all OFF; parity script-verified 229 JS == 229
  C#, only cf.anim.locomotionPolish / cf.net.livingHub true.
- C# structural: 17 .cs brace-balanced, 16 .meta guids unique;
  EditMode proof-blocked-runner.
- Diff B16: 51 files, +1388/-0, 0 deletions, no binary/secrets.
- Patch: concordia-batch16.patch (f363475d4d..fbd1ae2b93).
