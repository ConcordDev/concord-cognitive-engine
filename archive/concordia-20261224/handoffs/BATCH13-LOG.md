# Concordia Batch 13 log — Ring lands B + main arc (13)

LOCAL HELD on local/concordia-b1-held-20261224, stacked on B12 head
e2573bfc75. Main 854033d3a8 at start AND end (ls-remote both,
unmoved, no rebase). Head 59d30c0bde, 13 commits one per ticket,
81 files +1963/-0, 0 deletions, no binary/secrets/raw.
Patch concordia-batch13.patch (e2573bfc75..59d30c0bde).
Generator gen_b13.py (+gen_b13_t1/t2/t3.py). Disk 14G free.
server/node_modules symlink (to b10-chem) used for tests only,
removed after, never committed (explicit adds only; 0 node_modules
paths in diff). Money off, gore off.

CANON CORRECTION: B12 SY-C29 "Dawn absent" was a folder-name
search miss. The Permanent Dawn IS the superhero land:
concordia-kingdom-snapshot maps folder superhero -> title "The
Permanent Dawn" + Ring gate "Refusal of the Win"; CP-01 superhero
specs carry 7 (CP-W18 count), creatures.json carries 5. meta.json
world_name "The Superhero City" is the in-world city name —
discrepancy named in CP-W18, not silently merged. Sere meta
"Corrupt Earth" vs land title "Sere" likewise named in CP-W20.
B12's Dawn bestiary honest-empty stands as-built (flag off) but is
superseded in fact; a Dawn bestiary derivation from superhero
creatures.json is now possible future work, not done here.

Per ticket (headless halves; editor/runner labelled, never claimed):
1. CP-W17 011109e7d8 Frontier 6: CP-01 concord-link-frontier specs
   reconcile 6/6, districts/services from real anchors, NPC faction
   counts, AR-07 editor labelled, spec-not-scene.
2. CP-W18 b9dc16580d Permanent Dawn 7: CP-01 superhero specs 7/7
   (canon correction above), AR-08 editor labelled.
3. CP-W19 d3e55f705e Crucible 6: CP-01 lattice-crucible specs 6/6,
   AR-09 editor labelled.
4. CP-W20 66f53578e1 Sere 11: CP-01 sere specs 11/11, AR-10 editor
   labelled; WF-12 waystone gate delegated — unattuned refused
   (sere-waystone-unattuned), attuned validates, attunement never
   assumed.
5. CP-W22 9f4a8f7a78 interiors part 2 + Seven Spokes Inn: B11 queue
   re-derived (6 sovereign-ruins capitals; part1 8 fantasy + part2
   6 = 14 reconciles, layouts valid); inn from real hub zone row
   (sanctuary, combat/pvp off, x60/z40/r30) + inn blueprint kinds
   via CP-INT-01, generated programme labelled not authored;
   editor placement proof-blocked-editor.
6. CP-W27 ceff0073a6 wilderness POIs (b): all 9 lands, 128 total =
   71 authored district anchors + 57 derived-unverified road
   midpoints (name-null), deterministic, discovered-only redaction,
   licence-safe dressing; no authored POI table — named.
7. WF-W25 72f531cc74 regional roads (b): all 9 lands, 70 settlements,
   87 declared edges, NO invented roads. Connectivity honest: only
   crime + sere connected; 7 lands disconnected, 105 unreachable
   pairs (tunya worst: 12 settlements/2 edges/10 components/63
   pairs; ruins 5 + fantasy 7 reproduce B11). Asymmetric + unknown
   declarations named per land.
8. SY-C30 9d3fc7b2ac Crucible+Sere bestiary: crucible creatures.json
   3 + sere bestiary.json registry 5 (no sere creatures.json —
   named, registry is source of record), discovered-only, counts
   reconcile, honest-empty named when absent.
9. SY-C33 27e6424072 Tide Colossus: REAL authored encounter
   (baseHp 6000, rising/surge/undertow, lockout 24h), scaling
   mirrors openInstance, damage cap 500 reject-not-clamp (pin
   crosses phases via capped hits), SY-C31 presenter. Home land
   honest-unassigned: land supplied = refused land-unassigned-q14;
   Q14 is Ramaj's decision (proof-blocked-decision).
10. SY-C34 000d3f88eb world boss spawns + Dawn nemesis: registry =
    2 authored bosses; caller schedule/window only, no schedule =
    honest-empty no fake spawn, unknown boss refused. Dawn nemesis:
    1 deduped authored ideological_nemesis link
    (enforcer_elias<->luminary_vesper), spawnable=false — no nemesis
    boss authored, named. Runner proof-blocked-runner.
11. AD-06 ebceb50ab2 main arc incl Sere: hub 7 + Sere 4 chains
    validate over real quest data; CP-02 canon = 41 quest files
    counted in pin; entry gate the_choice known-authored in canon;
    hub->Sere bridge quest ABSENT — missing link named, none
    invented. Server completion state (next-available gated on
    the_choice, per-arc + authored-content completion).
12. AD-A27 573050bc95 crime heat: real authority-heat substrate
    (fill/decay 2/s, suspicion FSM, bounty tiers), caller-supplied
    amounts only (no invented crime weights, tuning-pending),
    standing joins scoreToTier or no-record. Game-systems only.
13. AD-A28 59d30c0bde faction wars visible: Sere diplomatic_graph
    exactly 1 war edge (dovrane<->keshar); blood_feud/managed_parity/
    tension/rivalry counted separately, never promoted; caller
    active war-campaign records count, ended don't; markers anchor
    at real CP-01 capitals or coords null; no records = honest peace.

Proof: B13 pins+hello 47/47; checkpoints 5/10/13 rc0 (pins+hello);
fail-before byte-copy 3/3 (dawn/tide/main-arc rc1 stub -> rc0,
sha256-identical restore, never stash); regressions 25/25
(CP-W21/W26, WF-W24, SY-C29/C31/C32, CP-W14, AD-A25);
188-flag parity script-verified JS+C# (175+13), only
cf.anim.locomotionPolish + cf.net.livingHub true, all 13 new OFF;
C# structural (27 .cs balanced incl flags file, 26 meta guids
unique), EditMode proof-blocked-runner; editor AR-07/08/09/10,
interiors/inn/POI placement; decision Q14.
