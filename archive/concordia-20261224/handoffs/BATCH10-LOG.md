# Concordia Batch 10 log — adventure depth Hub + creature/interior (20)

LOCAL HELD on local/concordia-b1-held-20261224. No push/PR/merge/
deploy/live DB/money/external/spend. Money off; CC untouched,
Sparks not used this batch. Gore default OFF (Q11).
Base B9 head 1abe6bcbe9, main 854033d3a8 start AND end
(ls-remote verified both, unmoved, no rebase needed).
Head bcccb5f376, 20 commits one per ticket, 123 files
+2863/-0, 0 deletions, node_modules symlink never committed.
Patch concordia-batch10.patch (1abe6bcbe9..bcccb5f376).
Generator gen_b10.py + gen_b10_t1..t4.py.

Proof: B10 pins + hello-flags 64/64; checkpoints 5/10/15/20 rc0
(pins + hello each); fail-before byte-copy 3/3 (stealth-objective,
dialogue-trees, interior-grammar: absent rc1 → restored rc0,
sha256 identical, never stash). Flags: 20 new default OFF;
parity script-verified hello JS == C# defaults == hello-test
expected at 149 flags, only cf.anim.locomotionPolish +
cf.net.livingHub true. C# structural: 41 .cs balanced (20 mirror +
20 EditMode + ConcordiaFlags.cs), 40 new .meta guids unique;
EditMode proof-blocked-runner.

## Per ticket (all done-headless; labels are the remainder)

- AD-A08 d06e66be22 stealth_traverse: authored targets real
  (marker_beyond_patrol, asbir_chamber); server detection state
  required, detected run and client-only claim refused, absent
  state detection-unverified. cf.quest.stealthTraverse off.
- AD-A09 ce6cbff2d4 time_window: B4 world-clock segments/phase;
  real asbir_writing_hours; "Quartus" has no clock mapping in
  tree → window-undefined-honest, server spec required, wrap ok.
- AD-A10 18f3c91405 branch+clue: 9 moral quests, first decision
  wins / replay idempotent / switch refused; perceive_clue type
  absent in content (0, counted) → clues are authored
  breadcrumbs gated by unlocks_after completion.
- AD-A11 0ffc52cb20 craft objectives: event-sourced, server-only,
  eventId-deduped idempotent, client events refused named,
  capped at required_count (kael fiber x3 + recipe_torch real).
- AD-A12 96dd90aacf attend_event: real first_day_planted_cycle;
  server presence + dusk window; RSVP-is-not-attendance pinned.
- AD-A16 bc02af7cc5 Hub stories: 60 quests → 10 stories, 92
  links, 0 broken; 8 stories hub-attributed by authored hub_*
  tags, largest chain (32) unattributed-in-authored-data (no
  world_id on any quest); AD-A14 editor labelled.
- AD-A22 301388af2e dialogue trees: 141 nodes / 173 edges / 22
  branch options / 59 clues, 0 broken, 0 orphan options, 0
  cycles on real data; TEST fixture names broken/dup/cycle.
  CP-03 Grok slices NOT FOUND labelled; no dialogue generated.
- AD-A23 1de3fa5456 NPC schedules: deterministic 8-block
  derivation over npc-routines substrate, same-seed pin; unknown
  archetype fallback labelled; phase→block mapping
  assumption-labelled (substrates state no dawn offset).
- AD-A24 1ee7bf1b32 ambient density: population = input rows
  only (TEST 40: 20 active/20 resting at phase .25); PF-P09 caps,
  Ultra maxSkinned null stays null; culled named.
- AD-02 6fd336d1c7 living loop: staged tick (clock/schedules/
  ambient/events/quests) P0-24 shape, budgets tuning-pending
  proposals, over-budget deferred, failure isolated named,
  not-wired named; deterministic injected-clock TEST.
- CP-09 b7bb3fe024 hero archetypes: 108 manifest rows via AN-02
  rules (guard 6, archer 2, farmer 2 assigned bodies; rest
  unassigned named, 0 imported); undead strict 4
  (Skeletonzombie/Warzombie/Zombiegirl/copzombie), Brute/Demon/
  Mutant named non-undead; KayKit undead missing-named
  (FreePacks KayKit = hub-kit meshes only); licence preserved.
- AU-04 cbe25c1c3b creator+HUD: HairNames 6 and slider ranges
  pinned against AppearanceStore.cs/CharacterCreator.cs; clamp
  named, unknown hair/archetype refused; HUD missing slots
  named; runner proof-blocked-runner.
- AN-06 f7fe7c5917 rig audit: 65 entries (33 taxonomy + 32
  creature rows); missing rigs named by family (quadruped 23,
  amorphous 7, polyped 4, aquatic/serpentine/cephalopod…);
  retarget direct/partial-wings/aquatic-refused.
- AN-F20 10a9f573f5 locomotion: biped clips evidenced (Walking/
  Sneak_Walk/Crouch_Walk…), winged Flying, fish/eel swim;
  6 of 9 taxonomy families gap-named; speed null tuning-pending
  unless row carries walkMps; runner labelled.
- MA-07 b3ea7f9050 creature gore: default off Q11; no-blood
  families (undead/construct/amorphous/sprite/drift-kin)
  dissolve proposal labelled; Court/Hub suppressed even
  eligible-full; MA-02 editor labelled.
- CP-07 0477e59c97 Meshy placement: 33 assets = 66 files
  reconciles vs ASSET_RECONCILE (28 fauna + 5 bosses); every row
  blocked_pending Q8, placed 0, tradeable 0, never ruled.
- CP-05 4fb5673281 creatures compile: 32 rows / 8 worlds
  deterministic; real duplicate id gloom_stalker (fantasy +
  sovereign-ruins) named; bosses honest-empty (no boss flag in
  rows; Meshy bosses licence-blocked); spawn tables from
  BIOME_SPECIES, sundering universe missing-named; CP-03 labelled.
- SY-C26 3942e42c2e Ruins+Hub bestiary: 23 entries (6 authored
  rows + roster flavor incl. wraith_deer/archive_owl);
  discovered-only redaction; unknown discovered ids named;
  runner labelled.
- SY-C27 1f3d73b93b Sundering+Tunya: Tunya 33 registry fauna /
  45 total with roster, prefix system preserved, redaction;
  Sundering honest-empty, 3 missing sources named (no world dir,
  no creatures.json, no BIOME entry); editor labelled.
- CP-INT-01 bcccb5f376 interior grammar: seeded deterministic
  layout DATA over 69 real ROOM_TEMPLATES, labelled not a placed
  scene; validator catches overlap/disconnect/non-template
  furniture; unknown kind refused; runner labelled.

## Audit findings carried

- Duplicate creature id gloom_stalker across fantasy +
  sovereign-ruins creatures.json (CP-05 names it; content fix is
  a canon call, not silently deduped).
- No perceive_clue objective type, no Quartus clock mapping, no
  KayKit undead rows, no Sundering fauna sources, no boss flags
  in creatures.json — all named missing, none invented.
- CP-03 Grok slices still NOT FOUND (AD-A22/CP-05 labelled).
- Tuning-pending proposals labelled: living-loop budgets,
  family-gore rules, locomotion speeds, phase→block offset.
