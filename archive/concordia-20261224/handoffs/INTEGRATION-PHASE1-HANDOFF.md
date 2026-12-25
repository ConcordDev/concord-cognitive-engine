# Concordia integration Phase 1 handoff (B4-B7 combat/gear/quest/creative/mature)

Local held only. Nothing pushed/PR/merged/deployed; no live DB, editor, or spend.
Money off / CC record-only; gore default off; every cf.* flag default OFF.

## Stack
- Base: 8d2ec7924d (Phase 0 framework) on branch local/concordia-b1-held-20261224
  in ~/workspace/concordia-b1/wt. Live main ls-remote: 854033d3a8 (unchanged,
  = merge-base; no rebase performed or needed).
- Commits: 17f1a6bd18 combat (13) · a53be8b88e gear+loot (9) · f7aeba3d3d
  quest (7) · b0ea5c3022 creative+mature+death (8) · 28577fa72f C# composition
  (62 descriptors) · 9e143e9d70 pin. Head: 9e143e9d70.
- Patch: ~/workspace/concordia-b1/concordia-integration-phase1.patch
  (git diff 8d2ec7924d..HEAD). Claude lands in cadence; Ramaj merges.

## What is wired
- Server 37/37 Phase-1 wire modules: server/lib/concordia-integration-phase1.js
  with explicit static imports + registerConcordiaSystem per module
  (id = stem minus concordia-, ticket, phase 1, flag verified vs
  CONCORDIA_HELLO_FLAGS + module header), imported by
  concordia-integration-index.js, dispatched only through the Phase 0
  concordia:system consumer (gateway + domain). No unity-bridge/domain/
  gateway import (no circular). Stateful factories in ctx.state per
  system/user/world. DB modules (quest-journal, quest-sync, inventory-sync
  snapshot) take ctx.db + authenticated ctx.userId and refuse db_unavailable
  without db. Identity-sensitive ops force ctx.userId (parry defender,
  lock-on self, loot killer/claimer, journal/sync owner, death own-row).
  Loot roll seed derived server-side (world+death); client drops never
  forwarded. Travel arrival judged on ctx.worldId. Mature systems
  (death-respawn, ragdoll) additionally require cf.mature
  (mature_gate_off otherwise); ragdoll also needs eligibility + explicit
  gore setting or falls back to death-anim. Firearms/gunsmithing/
  spellcrafting outputs keep the non-physics Creative label + licence gate;
  spell cast cost only from a supplied cost row. Death/respawn never
  invents state (claim != death, respawn refuses pre-confirmation,
  sparks/CC charged 0).
- Flag corrections vs inventory extraction: quest-sync cf.quest.sync
  (not cf.save.autosave), ragdoll cf.mature.ragdolls (not cf.mature),
  observe-objective cf.quest.observeObjective (trailing dot dropped).
- C# 62/62: Aura/ConcordiaAuraComposition.Phase1.cs (+.meta,
  guid bf4313feac0b00ea359a11516947ac2c = md5(path)) implements partial
  AddPhase1 — 60 wire descriptors whose Probe invokes real behaviour
  (static call / const-property read / instance construct+call with safe
  inputs; mature probes safest-input) + 2 library (AnimValidation,
  TunyaSliceVerify) Library=true, listed unprobed. Flags via ConcordiaFlags
  constants (Ragdoll = MatureRagdolls). Vendor/Storefront descriptors read
  the Enabled gate only — panel behaviour is Phase 2, EnsurePanels wiring
  from Phase 0 stands (inventory's 60 wire C# rows include these two).
- Library rows left with reason: server concordia-anim-validation (AN-F24)
  + concordia-tunya-slice-verify (SY-03) unregistered — offline CI/runner
  verification tools, no runtime player path.

## Tests (exact counts)
Deps absent in sparse wt: temporary symlink server/node_modules ->
~/workspace/restaurant-build/wt/server/node_modules for test runs, removed
before final status (tree clean).
- scripts/concordia/integration-phase1.test.mjs: 7/7 — exact-37 catalog +
  verified flags; flag-off refusal for all 37; flag-on representative
  operation for all 37 executes ok:true (TEST inputs from per-ticket pins;
  TEST in-memory db via test-deps.mjs Database); honest refusals
  (mature_gate_off, db_unavailable, duplicate-hit, not-confirmed-dead,
  unlabelled Creative design, honest-empty bench panel); real gateway
  websocket concordia:system path for combat (parry), gear
  (equipment-slots), creative (gunsmithing-bench, label asserted), mature
  (ragdoll gore-off -> death-anim) + gateway flag-off; structural pins
  (37 imports, no circular import, library excluded; C# 62 classes each
  typeof + behaviour-invoking probe, 60 wire/2 library, flag consts exist).
- server/tests/concordia-system-consumer.test.js: 3/3.
- Existing per-ticket pins for touched modules: 37 files, 120/120.
- node --check: clean on phase1 module, index, test.

## Proof-blocked / owed
- C# compile + EditMode: proof-blocked-runner/editor (no dotnet/csc on VM;
  structural pin only — probe signatures hand-verified against class files).
- Unity PlayMode/HUD/hello visual: proof-blocked-editor.
- Enabling any cf.* flag live, money-on, gore default (Q11): Ramaj/operator
  calls, untouched. Built != merged/deployed/proven live.
