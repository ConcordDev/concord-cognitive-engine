# Batch 4 handoff — M1/M2 feel, perf, combat core A (20 tickets), LOCAL HELD

For Claude to land in cadence (stack splits anywhere; one commit/ticket).

- **B4 head: b000be5307** on branch local/concordia-b1-held-20261224
  (~/workspace/concordia-b1/wt). Main at start db4f5c9921; main moved
  mid-batch to 8bbb02b6a7 (#3389, zero file overlap with the stack),
  whole B1–B4 stack rebased conflict-free 73/73 and pins re-run.
  Post-rebase B3-equivalent head 0151df8c05. B1–B3 hashes in their
  handoffs/patches are pre-rebase (content identical, patches apply
  to db4f5c9921); B4 patch concordia-batch4.patch is
  0151df8c05..b000be5307. Per-ticket detail: BATCH4-LOG.md.
- Proof: B4 pins 70/70 fail-before/pass-after; server hello-flags +
  combat-state-netcode 18/18; scripts/concordia suite 213/216 (3
  pre-existing freeze fails = R3F/Godot trees absent from sparse
  worktree, untouched by B4). No Unity/dotnet on VM: all C#
  compile/EditMode proof-blocked-runner (new EditMode: ShakeSettings,
  GamepadLook, DayNightClock, WeatherState, PerfBudget, LightBudget,
  WeaponClipSets, HeavyAttackPresentation, DirectionalDodge,
  GuardParryPresentation, StaggerPresentation, DeathPresentation,
  NpcJobClips, FootstepSurface, UnifiedCombatTarget, SwingHitRegistry,
  StaminaModel). No binary/LFS/secrets/raw Mixamo in diff.
- Flags added default OFF both sides (10): cf.feel.shakeSettings,
  cf.input.gamepadLook, cf.world.dayNight, cf.world.weather,
  cf.anim.weaponSets, cf.anim.npcJobs, cf.audio.footsteps,
  cf.combat.unifiedTarget, cf.combat.oneHitPerSwing, cf.combat.stamina.
  Reused off: cf.perf.probe, cf.anim.combat. Trues untouched:
  cf.anim.locomotionPolish, cf.net.livingHub kill-switch. Money off.
- Wired into live code paths (all flag-gated, flag off = legacy exact):
  CombatFeel shake amplitude (AN-F22), Footsteps volume/pitch (AU-P03,
  surface "unknown" until editor detection), combat-netcode validateHit
  opt-in swing dedupe (SY-C02, absent arg = legacy). Everything else is
  resolver/model/tooling + mirrors awaiting editor/runner adoption.
- Honest gaps named in code, not filled: parry/guard-break/left-right
  dodge/rocked-left-back/non-front death/Karate-WingChun-Capoeira heavy/
  magic-idle/pistol-aim/woodcutter-smith-cook-sweeper work clips;
  per-surface footstep audio; Ultra perf budgets unset; runtime light
  count + all perf numbers NOT MEASURED; no live weather feed; no
  desktop build published, signing Q19; UAL2/KCC route Q9.

## Gates carried (none block B5 headless build)
- Ramaj: Q19 desktop signing/Apple developer (PF-03), Q9 animation
  source route (AN-04 + clip gaps), GATE-1 unified-target consumers.
- Editor cross-lane (Ramaj seat): AN-F21 camera/look wiring (F22 punch,
  F23 look path), AN-F08 upper-body layer (F11/F13/AN-08 playback),
  AN-F14 reaction system (F15/F16), AN-03 clip route (F13), AR-W09
  sky/lighting (W28/W29 application), surface detection (AU-P03),
  NPC behaviour scheduling (AN-F19).
- Runner/editor: EditMode suite, PF-01/P07/P10 measurement, PF-03
  player build on Unity-licensed runner, all feel passes.
- B1–B3 carried gates unchanged (CP-03 slices, Q2/Q5/Q6/Q12/Q13,
  money-on, P0-01, factions/tunya drift call).

## B5 readiness
Ready to stack on b000be5307. Re-verify ls-remote at B5 start; if main
moved again, rebase conflict-free + rerun pins or stay named (as B4 did).
