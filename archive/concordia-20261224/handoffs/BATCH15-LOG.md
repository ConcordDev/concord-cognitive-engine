# Concordia Batch 15 log — One universe: MMO (M6) (15)

LOCAL HELD on local/concordia-b1-held-20261224. No push/PR/merge/
deploy/live DB/money/external/spend. Money off, gore off.
Load bots ONLY local in-process TEST harness, bounded, never
prod/external.

- Base: B14 head 9a571e55a3. Main start AND end 854033d3a8
  (ls-remote verified both, unmoved, no rebase needed).
- Head: f363475d4d (15 commits, one per ticket).
- Diff: 94 files, +1880/-0, 0 deletions. 15 new server libs
  concordia-{aoi-interest,movement-authority,remote-players,
  nameplates,remote-combat,chat-panel,party-invite,party-hud,
  presence-visibility,load-bots,anti-cheat-basics,party-dungeon,
  two-client-test,overflow-instances,gate6-checklist}.js;
  pin + C# mirror/EditMode/meta each; + mu-01-load-report.mjs.
- Flags: 15 new, all default OFF; parity script-verified 221
  JS == C#, only cf.anim.locomotionPolish + cf.net.livingHub true.
  Flag-off parity pinned: WF-09 legacy broadcast, WF-10 legacy
  accept labelled, MU-M09 legacy all-visible, MU-02 off,
  MU-05 primary instance.
- Substrate audit first: MA-08 concordia-social-safety store
  (block/mute/report pending) reused by MU-M03/M05/M06/M09;
  concordia-session join/resume keyed by userId (MU-M09/M10);
  sampleRenderedHeight real terrain (WF-10); Hollow Warden
  SY-C32 + authored lockoutH 18h (MU-M08); deriveVitals SY-C16
  (MU-M07); content-moderation REPORT_CATEGORIES only — NO
  profanity/keyword filter exists in tree, named absent in
  MU-M05, not faked. Pre-existing sparse-checkout failures
  named, not run/claimed: godot-gateway-integration (43) and
  p0-event-loop-freeze (3) per task brief.

## Per ticket
- WF-09 8891b640c4 AOI: cell/3x3 subscription, sorted enter/
  leave diffs, flag-off legacy broadcast. cellM 64 tuning-pending.
- WF-10 3e15ed2dd9 movement authority: speed bound + terrain
  height vs sampleRenderedHeight, teleport/float rejected whole
  not clamped, single-stream seq guard. Bounds tuning-pending.
- MU-M02 aa80eae9ac remote players: interp between real samples,
  no extrapolation, no-sample absent, stale expiry 5s tuning-pending.
- MU-M03 da8b3d2752 nameplates: real identity rows (missing name
  null), report/block/mute menu via MA-08, blocked hidden.
- MU-M04 3081511976 remote combat: server events only, eventId
  dedupe, ack recorded never applied (P0-14), missing hp null.
- MU-M05 9e7d9a2ee0 chat REQ-1: world/cell/party/whisper,
  block+mute enforcement, rate limit 30/min tuning-pending,
  profanity filter absent-named (moderation = report queue).
- MU-M06 053cdc5e01 party invite: pending/accepted/declined/
  expired/cancelled, TTL 60s + size 5 tuning-pending, blocked
  inviter refused, in-memory TEST store labelled.
- MU-M07 e3b3d7ab1b party HUD: server hp only via deriveVitals,
  missing = null bar/down, never full.
- MU-M09 13de3f0ebb presence: AOI+block derivation, duplicate/
  resume dedupe latest-wins, away bound tuning-pending.
- MU-01 b6d79e87f9 load bots: bounded in-process TEST harness
  (caps 500 bots/200 ticks), measured only, capacity NOT claimed.
  Actual local runs (node v24.22.1, linux x64, this VM, seed 1,
  512m box, AOI cell 64m): 100 bots x 20 ticks = 2000 AOI checks,
  44.39ms, avgVisible 11.21, moves 2000 accepted/0 rejected,
  90102 ops/s. 500 x 20 = 10000 checks, 832.18ms, avgVisible
  57.65, moves 10000/0, 24033 ops/s. In-process derivation cost
  only; production capacity unestablished (plan risk #10).
  Report script scripts/concordia/mu-01-load-report.mjs.
- MU-02 aea48d96aa anti-cheat: speed/teleport/rate over WF-10,
  log-only default, enforce only enabled+enforce, FP guards
  (first sample, server teleport token, clock skew, lag slack).
- MU-M08 21e79ab1e3 party dungeon: Hollow Warden C32 encounter
  party-scaled (2p maxHp = baseHp x1.6 pinned), per-player
  lockout authored 18h TEST store, loot SY-G08 eligibility only,
  itemsMinted [], ccMoved 0.
- MU-M10 1a23acbe84 two-client REQ-4: two TEST clients vs local
  in-process harness, 9/9 steps pass (join-both, aoi-presence,
  chat-both, chat-block-enforced, party-accept, combat-present,
  combat-replay-deduped, combat-ack-not-applied,
  resume-no-duplicate). Unity-client leg proof-blocked-runner.
- MU-05 d6a606c0fd overflow: deterministic hash instance
  assignment, party-together, capacity 100/cell tuning-pending
  proposal (not measured), presence key = instanceId.
- GATE-6 f363475d4d headless half: checklist over supplied
  evidence records; missing = named fail; assembled MU-M10/
  RECONNECT/MU-01 from actual runs in pin. gatePassed always
  false here — NOT claimed passed.

## GATE-6 honest state
Headless evidence: all 14 MU/WF tickets + reconnect have pins/
records above. Outstanding, gate NOT passed: Unity two-client
rendering leg (proof-blocked-runner), EditMode C# mirrors
(proof-blocked-runner), production capacity (in-process MU-01
does not establish it; real gateway load test needed), Ramaj
gate judgement not recorded, editor session not claimed.

## Proof
- B15 pins + hello-flags 60/60 (final full run; checkpoints
  5/10 rc0 during build, 15 = final full run rc0, hello each).
- Fail-before byte-copy 3/3 (WF-09/MU-M05/GATE-6 stub rc1 ->
  restored rc0, sha256-identical; never stash).
- Regressions 15/15 (MA-08, MU-M01, MU-03, SY-C16 vitals,
  SY-C32 Hollow Warden).
- C#: 31 .cs brace-balanced (30 new + ConcordiaFlags), 30 meta
  guids unique; EditMode proof-blocked-runner.
- Symlink server/node_modules (to b10-chem) tests only, never
  staged (explicit adds), removed at end; tree clean.
