# Batch 4 log — M1/M2 feel, perf profiles, combat core A (20 tickets), LOCAL HELD

Stack: B3 head 0244b60479 (base main db4f5c9921 at start). Main moved
mid-batch to 8bbb02b6a7 (#3389, 3 files, zero overlap with the whole
B1–B4 stack); stack rebased conflict-free 73/73, pins re-run after.
Post-rebase: B3-equivalent head 0151df8c05 → **B4 head b000be5307**.
Branch local/concordia-b1-held-20261224 in ~/workspace/concordia-b1/wt.
Patch: concordia-batch4.patch (0151df8c05..b000be5307). One commit/ticket.
Note: the rebase rewrote B1–B3 commit hashes (content identical);
BATCH1–3 patches/handoffs still describe the pre-rebase hashes and
apply against db4f5c9921.

Proof totals: B4 pins **70/70** (fail-before/pass-after each ticket),
server unity-hello-flags + combat-state-netcode **18/18**, full
scripts/concordia suite 213/216 — the 3 fails are pre-existing
freeze-banner tests reading R3F/Godot trees not materialized in this
sparse worktree (B4 diff touches none of them). No Unity/dotnet on VM:
every C# compile/EditMode claim proof-blocked-runner (structural brace
check only). No binary/LFS/secrets/raw Mixamo in diff (121 files,
+3495/−3). Money off; CC record-only; nothing pushed/deployed.

Flags added default OFF both sides (10): cf.feel.shakeSettings,
cf.input.gamepadLook, cf.world.dayNight, cf.world.weather,
cf.anim.weaponSets, cf.anim.npcJobs, cf.audio.footsteps,
cf.combat.unifiedTarget, cf.combat.oneHitPerSwing, cf.combat.stamina.
Reused existing off flags: cf.perf.probe (PF-P07/P10), cf.anim.combat
(AN-F11/F12/F13/F15/F16). Pre-existing trues untouched:
cf.anim.locomotionPolish, cf.net.livingHub kill-switch.

| # | Ticket | Commit | Result | Pins | Proof / gate |
|---|---|---|---|---|---|
| 1 | AN-F22 shake respects settings | d918dffaf7 | done-headless | 3/3 | ShakeSettings resolver wired into CombatFeel LateUpdate; reduced-motion drops shake, cameraShake scales/clamps, flag off = legacy exact. ChaseCamera FOV punch = AN-F21 editor cross-lane |
| 2 | AN-F23 gamepad look curves | 7d4fd55338 | done-headless | 4/4 | Radial deadzone rescale + expo curve + sensitivity (0.2–3 mouse band), persisted settings shape in ConcordiaSettings, flag off = raw passthrough. Look-path wiring AN-F21 cross-lane |
| 3 | AR-W28 day/night | 3fb67518e5 | done-headless | 5/5 | Deterministic solar state epoch+lat/lon (NOAA approx), phase/intensity derived, invalid inputs named, game-clock scale tuning-pending. Sky/lighting look proof-blocked-editor, AR-W09 cross-lane |
| 4 | AR-W29 weather | f1efec4c8f | done-headless | 5/5 | State machine + season/hemisphere + seeded selection (weights tuning-pending); live feed honest not-configured, invalid feed named. Sky/particle application proof-blocked-editor |
| 5 | PF-P07 perf budget probe | 5631f6e0e5 | done-headless | 4/4 | PerfProbe medians vs PF-02 budgets all 4 profiles; no samples = NOT MEASURED, Ultra unset, fps reported unjudged. Measurement proof-blocked-editor/runner |
| 6 | PF-P10 light budget | d0a076e8e0 | done-headless | 3/3 | Serialized Unity YAML light count judged vs PF-02; code creation sites reported as sites only, runtime NOT MEASURED (editor) |
| 7 | PF-03 desktop pipeline + download | 25668fa45c | done-headless | 4/4 | Build-plan generator (3 targets, unsigned-labelled artifacts), dispatch-only workflow stopping loudly at Unity-runner step, download page honest not-built. Signing blocked-q19, no secrets/accounts; player build proof-blocked-runner |
| 8 | AN-04 optional sources UAL2/KCC | 0a7d6ac312 | done-headless | 4/4 | Importer/mapping tooling only; blocked-q9 without route approval, licence class only from declared metadata (CC0 never assumed), no network/download code (pinned) |
| 9 | AN-05 coverage matrix CI | 62f0066620 | done-headless | 3/3 | Generated from B3 interact map × Mixamo manifest: 19/27 mapped, 8 gaps named, 0 broken, counts reconcile; committed matrix doc; unity-ci headless step fails on broken |
| 10 | AN-08 magic+firearm clip sets | 413ed463c6 | done-headless | 2/2 | 9 verbs mapped to real manifest clips (magic/firearm/archery), 7 gaps null named, no substitution. Playback AN-F08 cross-lane |
| 11 | AN-F11 heavy attack | 1ad6b4d197 | done-headless | 3/3 | Per-style clip plan real-or-null (Karate/WingChun/Capoeira heavy gaps named); timing/shake/trail cited from CombatMotion/CombatFeel constants, verified in source. AN-F08 cross-lane, feel proof-blocked-editor |
| 12 | AN-F12 directional dodge | d19b47ac36 | done-headless | 3/3 | Angle-sector resolver; back/forward clips real, left/right null named; i-frame/distance tuning-pending proposals |
| 13 | AN-F13 guard+parry | b163de6b3b | done-headless | 3/3 | Presentation reads HitResolver outcomes, never decides; guard clips real, parry/guard-break null named; parry window tuning-pending. AN-F08/AN-03 cross-lane |
| 14 | AN-F15 stagger/knockdown/get-up | 7b5320b594 | done-headless | 3/3 | ActorState tier + direction + stance; rocked front/right real, left/back null named; knockdown liver-shot-specific note. AN-F14 cross-lane |
| 15 | AN-F16 death directional | 63071e51cb | done-headless | 3/3 | Front Falling_Back_Death real; back/left/right null named (fall clip not substituted); terminal/already-downed/not-dead guards. AN-F14 cross-lane |
| 16 | AN-F19 NPC job animations | fe91227c1b | done-headless | 2/2 | 15 jobs × work/idle/talk; mapped manifest-real, woodcutter/smith/cook/sweeper work null named (AN-F17 gaps) |
| 17 | AU-P03 footsteps by surface | 6fb5a8366d | done-headless | 4/4 | Real generic Kenney set verified on disk (10 ogg); per-surface audio missing-generic-fallback named; volume/pitch/crouch/reduced-motion logic; Footsteps.cs wired gated, flag off = legacy. Surface detection editor cross-lane |
| 18 | SY-C01 unified combat target | 76d87cdbaa | done-headless | 3/3 | Shared pure resolver server lib + C# prediction mirror; named rejections, tuning-pending weights, sticky hysteresis, deterministic ties. GATE-1 consumer adoption labelled |
| 19 | SY-C02 one hit/target/swing | d0e7ec1150 | done-headless | 4/4 | Dedupe registry server + C# mirror, swing-id idempotent, injected-clock expiry; validateHit opt-in swing arg checked last (absent = legacy exact) |
| 20 | SY-C06 stamina model | b000be5307 | done-headless | 5/5 | Server-authoritative pure model + C# mirror; rates/max/block-factor 0.55 cited from player-stamina/city-presence/HitResolver; combat costs tuning-pending not canon; atomic spend, guard-break signal |

## Data-integrity notes
- Every clip name verified against docs/concordia/mixamo-clips-manifest.json
  in its pin; missing clips are null + named gap, neighbours never substituted.
- PF-P07/P10 invent no measurements: NOT MEASURED / unset / runtime-not-measured
  are first-class verdicts. TEST fixtures labelled TEST in pins.
- AR-W29 never claims live weather; PF-03 never claims a signed/published build;
  AN-04 never assumes CC0. Tuning proposals labelled tuningPending/proposal
  wherever no source value exists in tree (dodge i-frames, parry window,
  target weights, stamina costs, weather weights, footstep pitch, gamepad curve).
- Cited-not-invented constants verified against source in pins: CombatMotion
  1.28/0.36/0.55, CombatFeel shake/trail, HitResolver 0.55, player-stamina rates,
  PF-02 profile budgets, Footsteps 0.4/0.62/0.5.
