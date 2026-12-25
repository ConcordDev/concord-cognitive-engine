# Batch 5 handoff — Combat core B + mature core (20 tickets), LOCAL HELD

For Claude to land in cadence (stack splits anywhere; one commit/ticket).

- **B5 head: e416cce532** on branch local/concordia-b1-held-20261224
  (~/workspace/concordia-b1/wt), stacked on B4 head b000be5307.
  Main 8bbb02b6a7 at start and end (ls-remote both) — no rebase.
  Patch concordia-batch5.patch = b000be5307..e416cce532.
  Per-ticket detail: BATCH5-LOG.md.
- Proof: B5 pins 41/41 fail-before/pass-after; unity-hello-flags 3/3;
  combat-state-netcode + godot/unity gateway + unity auth 47/47;
  scripts/concordia 254/257 (3 pre-existing freeze sparse artifacts,
  B4-named, untouched). No Unity/dotnet: all C# proof-blocked-runner
  (20 new EditMode files). No binary/LFS/secrets/raw in diff.
- Flags added default OFF both sides (19): cf.combat.weaponSwitch,
  blockArc, parry, perilCounters, poise, lockOn, aimAssist,
  courtRefusal, stableHostileIds, eventConsumer, archetypes,
  attackTokens, projectiles; cf.feel.hitstop; cf.hud.enemyHealthBars,
  damageNumbers, playerVitals; cf.mature.notice;
  cf.social.reportBlockMute. MA-01 reuses cf.mature (stays OFF).
  Trues untouched: cf.anim.locomotionPolish, cf.net.livingHub. Money off.
- Wired live (flag-gated, off = legacy exact): SY-C18 validateHit
  opt-in court refusal; MA-01 matureEligible in Unity hello via opt-in
  gateway extras (Godot hello byte-identical; account-shape provider
  absent = false, never inferred). Rest = pure models + C# mirrors.
- Honest gaps named in code: all combat windows/thresholds labelled
  tuningPending proposals (feel pass owns); arena geometry absent
  (caller-asserted inArena); archetype stats absent where rows carry
  none; MA-08 store in-memory TEST (DB adapter caller's); report =
  pending recorded, no moderation outcome claimed; SY-C21 ack recorded
  not applied (P0-14 divergence, Ramaj call); gore default off until Q11.

## Gates carried (none block B6 headless build)
- Ramaj: Q11 default gore level (MA-01), P0-14 ack divergence (SY-C21),
  GATE-1 unified-target consumers, Q19 signing, Q9 animation source.
- Editor cross-lane (Ramaj seat): SY-C04 weapon presentation, AN-F21
  camera/look (C12), AN-F12/F13/F15 clips, SY-C16 HUD look, SY-C22
  archetype placement, plus B4-carried AN-F08/F14, AR-W09.
- Runner/editor: EditMode suite, SY-C20 Play id stability, feel passes
  for every tuning-pending number, MA-11 notice render.
- B1–B4 carried gates unchanged (CP-03, Q2/Q5/Q6/Q12/Q13, money-on,
  P0-01, factions/tunya drift).

## B6 readiness
Ready to stack on e416cce532 (Gear, inventory, quest spine; deps
batches 1/3/5, cross-lane GATE-1/GATE-2/SY-G02). Re-verify ls-remote
at B6 start; if main moved, rebase conflict-free + rerun pins or stay
named (as B4 did). Note SY-G03 depends on SY-C05 (done, this batch).
