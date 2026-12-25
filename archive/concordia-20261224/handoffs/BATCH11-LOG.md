# Concordia Batch 11 log — first continents Ruins+Sundering, interiors, streaming (14)

LOCAL HELD on local/concordia-b1-held-20261224, stacked on B10 head
bcccb5f376. Main 854033d3a8 at start AND end (ls-remote both,
unmoved, no rebase). Head 14dfe71d35, 14 commits one per ticket,
89 files +2303/-0, 0 deletions, no binary/secrets/raw.
Patch concordia-batch11.patch (bcccb5f376..14dfe71d35).
Generator gen_b11.py (+gen_b11_t1/t2/t3.py). Disk 14G free (floor 10).
server/node_modules symlink used for tests only, removed after,
never committed (explicit adds only).

Per ticket (all data/code only; placed-scene claims never made):
1. CP-W12 26c7febda7 Ruins settlements: district/service/anchor
   derivation from CP-01 sovereign-ruins specs, count 6 reconciles,
   12 districts (6 trade+6 lore), authored NPC faction counts;
   services only from anchor kinds present. proof-blocked-runner.
2. CP-W13 8963eb9906 Sundering 8: fantasy canon folder, count 8,
   16 districts; fauna scoped exactly — 5 authored fantasy
   creatures counted, sundering-keyed sources absent/named
   (no content/world/sundering, no BIOME_SPECIES sundering).
3. CP-INT-02 d8d68449e7 room props: HubKit 796 rows via CP-08,
   licence verbatim, blocked excluded; sample layout 5/15 slots
   assigned, 10 gaps named (no stem-token match), reconciles.
4. CP-W21 9e6a1b68ae capital interiors part 1: first 8 of 14 real
   Ruins+Sundering capitals, CP-INT-01 grammar layouts valid 8/8,
   programme rule stated (city_hall + anchor rooms), 6 named
   part-2 queue. proof-blocked-editor placement.
5. WF-06 29b42bf2d1 HLOD/impostor: catalog over 4540 real rows
   (hubkit+organic+nature): 921 catalogued, 3619 blocked excluded
   (all freepacks/nature), 104 impostor candidates, tiers
   lods125/medium280/small422/large94 (byte bands labelled
   tuning-pending). Dry-run bake script refuses --execute rc2.
   Bake proof-blocked-editor.
6. WF-07 2e463aeb23 scatter: CP-06 organic 125 -> 104 ruled/21
   reasoned, 29 flora rows -> 464 instances (16/row labelled
   estimate), buffer 3712 floats/14848 bytes stride32 validated.
   Render proof-blocked-editor.
7. WF-08 a683a9a559 nav tiles: 16 tiles from real
   sampleRenderedHeight, walkable 16/16 at labelled thresholds,
   24 edges, Dijkstra path validation; baked:false always, no
   fake navmesh. Dry-run script refuses --execute rc2.
   Bake proof-blocked-editor.
8. WF-11 af97d410cc water/coasts: real height samples, TEST level
   5m labelled estimate (no canon level in source): 1681 cells =
   190 water + 1491 land, 41 coast, 1416 flow (all downhill),
   1 swim volume descriptor for AN-F07 inSwimVolume.
   Editor look proof-blocked-editor.
9. WF-W23 629247221d street grid: all 14 settlements connected
   grid inside territoryRadius (authored units, metres not
   claimed), anchors/gate snapped, deterministic.
   Placement proof-blocked-editor.
10. WF-W24 d6ca02d5e2 regional roads: declared edges only —
    Ruins 9 edges/1 asymmetric/5 unreachable pairs, Sundering 13
    edges/5 asymmetric/7 unreachable pairs (declared roads do NOT
    connect every settlement; named, none invented). Dijkstra +
    travel estimate labelled. proof-blocked-runner.
11. CP-04 5ffb7b1103 Grok quests: importer/validator ready
    (19 authored objective types), authored tree classified
    36 files/123 quests all valid no dup ids; CP-03 NOT FOUND ->
    honest-empty import, zero quest content invented.
12. CP-10 b26b287c82 activity density: 9 lands compiled real
    counts, 70 settlements reconcile; tunya/sere creatures null +
    missing named (not zero-filled); no plan 4.11 target table in
    tree (searched) — targets caller-supplied labelled estimates.
13. CP-W26 f3cb50abb8 wilderness POIs: Ruins 11 candidates
    (6 district anchors authored + 5 road-midpoint derived-
    unverified, name null); discovered-only redaction;
    licence-safe dressing (blocked excluded); no authored
    wilderness POI table in tree — named gap.
14. SY-C31 14dfe71d35 boss presenter+bar: server-hp only via
    SY-C14, phases only from server table (absent = single-phase
    honest), presenter state machine; boss registry honest-empty
    from real creature rows. SY-C24 cross-lane, proof-blocked-runner.

Flags: 14 new all default OFF; parity script-verified hello JS ==
C# defaults == hello-test expected at 163 flags, only
cf.anim.locomotionPolish + cf.net.livingHub true.
Proof: B11 pins+hello 46/46; checkpoints 5/10/14 + hello rc0 each;
fail-before byte-copy 3/3 (lib removed rc1 -> restored
sha-identical rc0); regressions cp-01/wf-03/cp-int-01/cp-05/cp-06/
cp-08/an-f07/sy-c14 26/26; C# structural 29 .cs balanced, 28 meta
guids unique; EditMode proof-blocked-runner. Money off, gore off,
Meshy blocked never placed/tradeable (unchanged).
