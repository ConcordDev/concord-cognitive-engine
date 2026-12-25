# Concordia integration Phase 3 handoff (B10–B14 adventure/lands/chains)

Local held only. Nothing pushed/PR/merged/deployed; no live DB, editor, or spend.
Money off / CC record-only; gore default off; every cf.* flag default OFF
(only cf.anim.locomotionPolish + cf.net.livingHub true platform-wide, neither
Phase 3). Built ≠ merged/deployed/proven live.

## Stack
- Base: 1d84097541 (Phase 2 complete) on branch local/concordia-b1-held-20261224
  in ~/workspace/concordia-b1/wt. Live main ls-remote at start AND end:
  854033d3a81a1cf27329ccb99d6428e5e79b9eed (unchanged, = merge-base;
  no rebase performed or needed).
- Commits: 04327848e0 B10 adventure (15) · 431b7aae6e B11+B12 lands/mounts (17)
  · fa501e72f1 B13 lands (10) · 01da379b2a B14 chains/guild/stream/minigames/
  vehicles/WorldLaw (13) · 4f6593142c C# composition (70 descriptors)
  · 46b9ca0b56 pin. Head: 46b9ca0b56. 5 files, +2517/-1.
- Patch: ~/workspace/concordia-b1/concordia-integration-phase3.patch
  (git diff 1d84097541..HEAD, 145,346 bytes). Claude lands in cadence;
  Ramaj merges.

## What is wired
- Server 55/55 Phase-3 wire modules: server/lib/concordia-integration-phase3.js
  (1,652 lines), explicit static imports + registerConcordiaSystem per module
  (id = stem minus concordia-, ticket, phase 3, flag verified vs
  CONCORDIA_HELLO_FLAGS + module header + ConcordiaFlags; corrections:
  attend-event cf.quest.attendEvent and horde-extraction
  cf.play.hordeExtraction — inventory trailing dots dropped), imported by
  concordia-integration-index.js, dispatched only through the concordia:system
  consumer. Catalog 114 = Phase1 37 + Phase2 22 + Phase3 55. No
  unity-bridge/domain/gateway import. Two named substrates beyond the 55:
  concordia-hub-towns deriveTowns (guild anchors), concordia-containers
  createContainer (wagon/horse cargo counterpart); plus world-terrain
  sampleRenderedHeight and world-clock getWorldPhase.
- Content through real loaders, counts recomputed (pinned in test):
  authored quests 135 (root 60 + sub-worlds 63 + tunya 8 + sere arc 4);
  land-chain quests 75 (crime/grid 18 + crucible/tunya/sere 21 +
  sundering/dawn 18 + frontier/ruins 18 substrate); dialogue 135 quests /
  14 moral / 72 clues / 0 broken; NPCs 137; creatures 32 across 8 worlds
  (sere+tunya no creatures.json, bosses honest-empty); CP-01 settlements 70
  (frontier 6, crime 7, cyber 7, fantasy 8, crucible 6, sere 11, ruins 6,
  superhero 7, tunya 12), anchors 138; bestiaries ruins+hub 23, tunya 45
  (33 registry fauna), crucible/sere 8, frontier 3; asset manifest 25,823
  rows (HLOD catalogued 12,830, blocked_pending excluded 12,993);
  Mixamo manifests 108 characters / 110 clips (hero assigned 19, imported 0,
  undead 4); faction war exactly 1 (dovrane↔keshar, anchored real capitals;
  hostile/rivalry never promoted); capitals 14 = part1 8 + part2 6;
  wilderness POIs 128 (71 authored anchors + 57 derived-unverified midpoints);
  jobs census 137 NPCs, matched 43, unmatched 100 named; minigames 10
  registry rows entrySparks null; mounts 9 topology candidates, 0 confirmed,
  speed null; Tide Colossus authored 6000hp, damage cap enforced,
  attacker = ctx.
- Identity forced from ctx.userId (branch session, pack-horse leader,
  throwable shooter, Tide attacker, exchange seller, guild access user,
  minigame player stamp, black-market user traffic). Client assertions of
  server truth are stripped, gates refuse by name: attend presence
  (rsvp-is-not-attendance), stealth detection (detection-unverified),
  craft events relabelled source:"client" (client-sourced-event-refused,
  progress stays honest 0), horde waveClear serverEvent forced false
  (client-claim-refused), black-market senderKind forced "user"
  (fictional-traffic-only-user-system-refused), sere waystoneAttuned forced
  false (sere-waystone-unattuned), WorldLaw flagOn forced false
  (mechanics inactive, assess enforced:false — Q12a OFF, describe/assess
  only). Caller-supplied rows (listings, claims, membership, stream records,
  completed-ID sets, transforms) are labelled caller-supplied; a server
  caller must source them from the proper substrate.
- Money/licence: black-market + exchange record-only ccMoved 0; exchange
  blocked_pending / in_game_only (raw Mixamo) / unknown licence refused,
  unknown lens refused, duplicate listing refused, price-0 free valid;
  Meshy placed 0 / tradeable 0 blocked_pending until Q8; HLOD + room-props
  exclude and count blocked rows; hero in_game_only preserved, guid null =
  not imported; guild rentCc 0; vehicle fare recorded never charged;
  minigame entry Sparks null; horde reward Sparks intent only ccMoved 0,
  CC provenance refused; throwables Creative label + licence required,
  engineering/physics claims refused, gore always false; music Q20
  downloads 0 (library).
- Honest-empty preserved, never invented: Grok CP-03 slices absent
  (import received 0); ambient audio beds 10/10 lands missing (real tree is
  Footsteps .ogg only); vehicle meshes missing (mesh null, meshMissing);
  road disconnects (9 lands, 87 declared edges, only crime+sere connected,
  7 disconnected, 105 unreachable pairs, tunya 10 components); hub→Sere
  bridge unauthored; sundering + dawn bestiaries honest-empty (dawn
  discrepancy explicit: B12 dawn-keyed content absent vs B13 canon
  Dawn = superhero land — superhero rows not fed as dawn rows); stream
  screens idle honest-empty, viewerCount record-only or null; guild halls
  empty without a claim; bosses list empty in creatures compile (authored
  encounters are Hollow Warden + Tide Colossus only); KayKit undead absent.
- Library rows unregistered with reason: creature-rig-audit AN-06 (editor
  retarget audit), prim-replacement AR-14 (editor art plan),
  legacy-ring-retirement WF-13 (migration plan, deletions 0),
  music-sourcing AU-01 (Q20 registry, downloads 0), rating-self-assessment
  MA-09 (review report, no rating claimed), vehicle-mesh-pipeline SY-06
  (asset-import manifest; surfaced via ground-vehicles meshMissing).
- Substrates not Phase-3 server rows (not dropped, not double-registered):
  bestiary-crime-grid, hollow-warden (C# descriptor is Phase 3; server
  module imported by party-dungeon/raid-roster), main-arc,
  world-boss-spawns, land-chains-frontier-ruins, interior-grammar,
  npc-schedules, time-window, creature-gore, boss-presenter,
  capital-interiors, regional-roads, ruins-settlements, wilderness-pois.

## C#
- ConcordiaAuraComposition.Phase3.cs (+.meta guid b547e287ed42aa2a943bca631a84ee30
  = md5 of repo-relative path): AddPhase3 with exactly 70 descriptors —
  65 wire probes invoking real behaviour/consts with safest inputs
  (CreatureGore.NoBlood gore-off, attend/stealth server-known false,
  Meshy/HLOD/room-props blocked_pending side, black-market/exchange/guild/
  jobs ccMoved/moneyMoved 0, ambient beds 0, mounts confirmed 0,
  WorldLaw Q12a undecided + mechanics inactive) + 5 library listed unprobed
  (CreatureRigAudit, PrimReplacement, LegacyRingRetirement, MusicSourcing,
  RatingSelfAssessment). Flags via ConcordiaFlags constants verified;
  no Phase-1/2 duplicate descriptors (structural pin asserts disjoint).
- proof-blocked-runner/editor: C# compile/EditMode/PlayMode/HUD/visual not
  proven; structural pins only.

## Tests (exact)
- scripts/concordia/integration-phase3.test.mjs: 7/7 (catalog 55 + Phase1 37
  + Phase2 22 intact + 6 library excluded; flag-off refusal all 55; flag-on
  representative ops all 55 — black-market named honest refusal; recomputed
  counts + money/licence/honest-empty/identity-spoof/server-truth-strip
  refusals; gateway websocket adventure branch-clue + land regional-roads-b
  tunya + guild access spoof visitor + vehicle meshMissing/fare 0 + flag-off;
  structural server 55 imports + 2 named substrates, no circular;
  structural C# 70/65/5, probes invoke, flag consts exist, no Phase1/2 dupes).
- Consumer server/tests/concordia-system-consumer.test.js: 3/3.
- Phase 1 regression 7/7; Phase 2 regression 7/7.
- Existing per-ticket pins for all 55 touched server modules: 55 files,
  176/176 tests pass.
- node --check clean: concordia-integration-phase3.js,
  concordia-integration-index.js, integration-phase3.test.mjs.
- Temporary server/node_modules symlink used for tests and removed;
  git status clean at end.

## Exceptions / remainders (named, not silent)
- Server-truth substrates owed before those gates can pass: presence
  (attend), detection state (stealth), server craft-event source,
  wave-clear server event (horde), NPC/emergent actor context
  (black-market fictional-traffic path — its internal licence/heat gates
  are partly unreachable through the consumer until then), sere waystone
  attunement record. Each system still executes real ops/refusals today.
- Session state (branch/wagon/horse/horde run/Tide encounter) is
  per user/world consumer state; durable persistence is caller-side.
- CP-03 Grok slices absent; ambient beds absent; vehicle meshes absent;
  road disconnects + hub→Sere bridge unauthored (content work, not wiring);
  Tide home land unassigned Q14 proof-blocked-decision; Meshy Q8
  blocked_pending; WorldLaw Q12a off; music Q20 downloads 0.
- Dawn/sundering bestiary gaps + dawn canon discrepancy named above.
- Flag enablement, money, gore defaults remain Ramaj/operator calls.

## Next
Claude lands the Phase-3 stack in cadence (one app/PR discipline as ruled);
Ramaj merges. Then integration Phase 4 / remaining inventory per
DOUBLE-CHECK.md; editor 56 stays Ramaj's seat; runner/editor proof grouped
as proof-blocked until a runner/editor pass exists.
