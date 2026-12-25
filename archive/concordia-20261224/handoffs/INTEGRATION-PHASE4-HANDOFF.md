# Concordia integration Phase 4 handoff (B15 MMO + B16 companions/raids/dungeons/localization/accessibility)

Local held only. Nothing pushed/PR/merged/deployed; no live DB, editor, or spend.
Money off / CC record-only; gore default off; every cf.* flag default OFF
(only cf.anim.locomotionPolish + cf.net.livingHub true platform-wide, neither
Phase 4). GATE-6 NOT claimed passed. Built ≠ merged/deployed/proven live.

## Stack
- Base: 46b9ca0b56 (Phase 3 complete) on branch local/concordia-b1-held-20261224
  in ~/workspace/concordia-b1/wt. Live main ls-remote at start AND end:
  854033d3a81a1cf27329ccb99d6428e5e79b9eed (unchanged, = merge-base;
  no rebase performed or needed).
- Commits: 5d98c87b31 B15 MMO (6) · e6ef08f4dd B16 (5) · c0966f4cb2 AU-03
  accessibility fixes · 9fdb63816f C# composition (20 descriptors) ·
  5fc5dcfed8 pin. Head: 5fc5dcfed8. 9 files, +1287/-9.
- Patch: ~/workspace/concordia-b1/concordia-integration-phase4.patch
  (git diff 46b9ca0b56..HEAD, 74,541 bytes). Claude lands in cadence;
  Ramaj merges.

## What is wired
- Server 11/11 Phase-4 wire modules: server/lib/concordia-integration-phase4.js
  (574 lines), explicit static imports + registerConcordiaSystem per module
  (id = stem minus concordia-, ticket, phase 4, flag verified vs
  CONCORDIA_HELLO_FLAGS + module header + ConcordiaFlags; correction:
  nameplates cf.ui.nameplates. -> cf.ui.nameplates, terminal dot dropped),
  imported by concordia-integration-index.js, dispatched only through the
  concordia:system consumer. Catalog 125 = Phase1 37 + Phase2 22 + Phase3 55
  + Phase4 11. No unity-bridge/domain/gateway import. Three named substrates
  beyond the 11: concordia-social-safety (MA-08 store), concordia-companions-
  content (CP-11 census), concordia-raid-roster (CP-12 authored bosses).
- Gateway duplicates untouched, deliberately: legacy party:request
  (concordia-play handlePartyRequest), MU-06 resume dedupe and MU-04
  single-stream in godot-gateway.js are not Phase-4 wire modules, so no
  gateway edit was made and flag-off legacy behaviour is byte-identical
  (pinned: legacy party:request still answers beside concordia:system).
  AOI/chat/movement-authority/party-invite/presence/remote-combat server
  modules are likewise substrates, not Phase-4 server rows; their C#
  mirrors are Phase-4 descriptors.
- B15: anti-cheat log-only through the consumer (subject/prev/seq
  server-kept in ctx.state; payload enforce stripped+named, teleport token
  refused teleport-token-server-issued-only; teleport violation recorded,
  move accepted, punished:false — ban/kick do not exist in the module);
  nameplates viewer=ctx over MA-08 safety store in ctx.state (blocked
  excluded from plates, report recorded pending, no outcome claimed,
  missing display name null); overflow assignee=ctx deterministic hash
  (resume-stable, presenceKey returned, capacity 100 tuning-pending,
  client partyInstance stripped pending a server party record);
  party-dungeon roster must include ctx + hitter=ctx over authored Hollow
  Warden (4000 base, party-of-2 maxHp 6400, damage cap reject-not-clamp,
  loot eligibility record-only ccMoved 0); party-hud viewer-in-party gate,
  missing server hp null (never rendered full); remote-players self stream
  excluded, linear interpolation, stale-expired, no extrapolation,
  no-samples absent (never invented at origin).
- B16: accessibility-audit over the real server/lib concordia sources
  (caller source sets never accepted) + palettes/subtitles/settings ops;
  companions CP-11 census recomputed 137 NPC rows / 32 creature rows /
  135 quest rows, 0 markers honest-empty (recruit refused
  unknown-companion-not-in-cp11-registry, caller registry stripped,
  recruiter=ctx, loyalty score null tuning-pending); dungeon-roster
  2 authored (hollow_warden 4000, tide_colossus 6000, both land null
  unassigned) + 33 gap vs ~35 target reconciles, unknown dungeon refused;
  localization 210 source strings / 60 root quests recomputed (basis named:
  sub-world/tunya/sere quest strings excluded), 0 supplied locales,
  validate names all 210 missing keys (sampled with total), fallback
  exact->language->source->key named, no fake locale/machine translation;
  raids exactly raid:hollow_warden + raid:tide_colossus (party-of-2 Tide
  maxHp 9600 = 6000x1.6, hitter=ctx, over-cap rejected whole, solo refused
  party-size-out-of-proposal-bounds tuningPending, abandon member-gated,
  loot record-only ccMoved 0). Party-dungeon/raid stores are the opener's
  per-user/world session store (module-labelled in-memory TEST store;
  prod adapter is dungeon-instance DB — named remainder).
- Library/test-only rows unregistered with reason: concordia-gate6-checklist
  (GATE-6 checklist evaluator, gate NOT claimed), concordia-cloud-streaming-
  spike (PF-08 Q17 decision brief, no runtime/spend), concordia-load-bots
  (MU-01 test-only, capacity not claimed), concordia-two-client-test
  (MU-M10 test-only, Unity leg proof-blocked-runner).

## Accessibility fixes (AU-03)
- Before (audit at Phase-4 start, real lib scan): 4 violations — palette
  okabe-ito player #0072B2 ratio 3.567 < AA 4.5; motion unguarded
  concordia-ambient-density.js ("animated"), concordia-integration-phase2.js
  ("trail" inside "trailing"), concordia-integration-phase3.js ("animated");
  scanned 218, compliant 6.
- After: 0 violations, clean:true; scanned 219 (phase4 adapter added),
  compliant 8, palette role pairs 12 all pass.
- Palette: player role now AA-lightened same-hue derivative #1F8AC0 =
  4.805:1 on #101418 (distinct from neutral skyBlue #56B4E9); published
  OKABE_ITO set kept verbatim in module, deviation named in comment
  (OKABE_ITO_PLAYER_AA). Value tweak preserving mode identity; final
  in-client look remains proof-blocked-editor.
- Reduced motion: concordia-ambient-density reducedMotion=true gates the
  animated set to 0 (counts.static = active, population/activity unchanged,
  default behaviour exact); Phase-3 ambient-density adapter forwards
  input/settings reducedMotion. Phase-2 adapter comment "trailing dot" ->
  "terminal dot" (AU-P14 keyword false positive in a flag-correction note,
  no motion surface — named here, not smoothed).
- Presentation checklist stays proof-blocked-editor/runner; no remainder
  violation is hidden — audit rerun is pinned at 0 in the Phase-4 test.

## C#
- ConcordiaAuraComposition.Phase4.cs (+.meta guid fc6681c5ef065d00639afb6fc93c0804
  = md5 of repo-relative path): AddPhase4 (already declared+called in core)
  with exactly 20 descriptors — 16 wire probes invoking real behaviour/consts
  with safest inputs (anti-cheat Enforces(true,false) log-only, profanity
  filter absent-named, party-dungeon CcMoved 0, party-HUD missing-hp null,
  remote-combat AckAppliesDamage false, companions honest-empty/CP-03
  missing, dungeon authored 2/gap 33, localization source-only/no fake
  locales, raids authored 2/loot record-only) + 4 library listed unprobed
  (Gate6Checklist GatePassed false, LoadBots local TEST scope, TwoClientTest
  Unity leg proof-blocked-runner, CloudStreamingSpike Q17 undecided).
  Flags via ConcordiaFlags constants verified; no Phase-1/2/3 duplicates
  (structural pin asserts disjoint).
- proof-blocked-runner/editor: C# compile/EditMode/PlayMode/HUD/visual not
  proven; structural pins only.

## Tests (exact)
- scripts/concordia/integration-phase4.test.mjs: 7/7 (catalog exactly 11
  phase4 + prior 114 intact + total 125 + 4 library/test-only excluded +
  flags default-off in hello source; flag-off refusal all 11; flag-on
  representative ops all 11 — companions named honest refusal; recomputed
  counts 137/32/0, 2+33, 4000/6000/9600/6400, 210/60 missing-210 +
  money ccMoved 0 + honest-empty + identity-spoof + server-truth strips +
  anti-cheat log-only + overflow deterministic + accessibility before/after
  4->0 exact; gateway websocket presence + anti-cheat teleport log-only +
  raid open/hit spoof + localization + accessibility palettes + flag-off +
  legacy party:request untouched; structural server 11 imports + 3 named
  substrates, no circular; structural C# 20/16/4, probes invoke, flag
  consts exist, no Phase-1/2/3 dupes).
- Consumer server/tests/concordia-system-consumer.test.js: 3/3.
- Phase 1 regression 7/7; Phase 2 regression 7/7; Phase 3 regression 7/7.
- Existing per-ticket pins for touched modules (11 wire + 3 substrates +
  AU-P12/P13/P14 + AD-A24 + GATE-6/PF-08/MU-01/MU-M10 + WF-09/WF-10/
  MU-M04/MU-M05/MU-M06/MU-M09 + SY-C32/SY-C16): 30 files, 111/111 pass.
- node --check clean: concordia-integration-phase4.js,
  concordia-integration-index.js, concordia-colorblind-palettes.js,
  concordia-ambient-density.js, concordia-integration-phase2.js,
  concordia-integration-phase3.js, integration-phase4.test.mjs (7 files).
- Temporary server/node_modules symlink used for tests and removed;
  git status clean at end.

## Exceptions / remainders (named, not silent)
- Server-truth substrates owed before stripped gates can pass: anti-cheat
  enforcement operator config + server teleport-token issuance, overflow
  party-together server party record, presence/AOI population + remote
  sample feeds, server vitals feed for party HUD, nameplate identity rows
  from presence. Caller rows are labelled caller-supplied until then.
- Session state (anti-cheat log, safety store, party-dungeon/raid
  instances, companion state) is per user/world consumer state; the
  dungeon/raid store is the opener's session — other members dispatching
  from their own state get unknown-instance until the dungeon-instance DB
  adapter feeds ctx. Durable persistence is caller-side.
- Content gaps unchanged and named: companions 0 markers (authoring owed,
  CP-03 absent), dungeons 33 short of ~35, raids 2 authored (plan 4 not
  met, AD-04/CP-12 narrowed acceptance stands), localization 0 locales
  (translation tables owed, editor rendering proof-blocked-editor),
  overflow capacity + raid party bounds + anti-cheat rate tuning-pending,
  chat profanity filter absent-named.
- GATE-6 not claimed passed (runner/EditMode/capacity/Ramaj judgement
  outstanding); load-bot numbers local in-process only, capacity not
  claimed; two-client Unity leg proof-blocked-runner; cloud-streaming
  Q17 undecided, spend $0.
- Flag enablement, money, gore defaults remain Ramaj/operator calls.

## Next
Claude lands the Phase-4 stack in cadence; Ramaj merges. Integration
inventory complete through Phase 4 (catalog 125); remaining work is
landing + runner/editor proof + server-truth substrates above; editor 56
stays Ramaj's seat.
