# Concordia Batch 12 log — boss, dungeon, mounts + Ring lands A (12)

LOCAL HELD on local/concordia-b1-held-20261224, stacked on B11 head
14dfe71d35. Main 854033d3a8 at start AND end (ls-remote both,
unmoved, no rebase). Head e2573bfc75, 12 commits one per ticket,
75 files +1726/-0, 0 deletions, no binary/secrets/raw.
Patch concordia-batch12.patch (14dfe71d35..e2573bfc75).
Generator gen_b12.py (+gen_b12_t1/t2/t3.py). Disk 14G free.
server/node_modules symlink (to b10-chem) used for tests only,
removed after, never committed (explicit adds only; 0 node_modules
paths in diff). Money off, gore off, Creative label enforced.

Per ticket (headless halves; editor/runner labelled, never claimed):
1. SY-C32 da1f8b8cc8 Hollow Warden: REAL authored boss found in
   dungeon-instance DUNGEON_ENCOUNTERS (baseHp 4000, guarded/
   sundered/desperate phase table, lockout 18h) — encounter state
   machine over it, party scaling mirrors openInstance (+60%/extra),
   damage-cap reject-not-clamp, SY-C31 presenter fed same server
   phase table. Creature boss-flags still honest-empty, Meshy
   licence-blocked named. Render proof-blocked-runner.
2. AD-A29 e7d2033f4f dungeon hold: per-land registry honest-empty
   (authored encounters carry no land field; hollow_warden +
   tide_colossus named unassigned, none placed by guess);
   idle/holding/complete/failed machine, caller wave count required,
   loot SY-G08 container claimable only on complete.
3. AD-A30 074eb056af horde/extraction: caller duration/zone required
   (none invented), wave clears server-events only (client claim
   refused), extraction distance+deadline validated, reward =
   Sparks intent via CI-01 provenance, settle only via CI-15
   awardRewardSparks; ccMoved 0, nothing moved, amount tuning-pending.
4. SY-W33 f8b67993e3 pack horse: idle/led/following machine, follow
   target derivation behind leader heading, caller lead-distance/
   speed required tuning-pending, cargo G08. SY-W32 mount has no
   server substrate in tree — proof-blocked-editor labelled.
5. SY-W34 0c65552ee8 hitched wagon: hitch requires led/following
   horse, wagon position/heading derivation at caller hitch length,
   stationary keeps last heading named, cargo G08, route check over
   B11 declared-road graph — real Ruins specs disconnected,
   unreachable honest, no road invented. Runner labelled.
6. SY-04 8a601b1103 throwables Creative: CI-08 label+licence gate
   (validateCreativeDesign reused; verdict/physics claims refused),
   Creative-mode-only, Court flower-law + Hub safe-zone refusal,
   throw via SY-C25 projectile, blast linear-falloff derivation from
   caller radius/max tuning-pending, gore:false pinned. Abstract
   game systems only, no real-world content.
7. CP-W14 3125d0c3e0 Tunya 12: CP-01 tunya specs reconcile 12/12,
   districts/services from real anchors only, NPC faction counts,
   AR-02 editor labelled, spec-not-scene.
8. CP-W15 943c7f0449 Crime 7: CP-01 crime specs reconcile 7/7,
   AR-05 editor labelled; game-systems spec data only.
9. CP-W16 4e7690b462 Grid 7: cyber = The Grid (meta.json pinned),
   CP-01 cyber specs reconcile 7/7, AR-06 editor labelled.
10. SY-C28 bdf55e043b Crime+Grid bestiary: crime 5 + cyber 5
    creatures.json + cyber bestiary registry 6 (deduped by id,
    counts reconcile from files in pin), discovered-only redaction.
11. SY-C29 c6f6246073 Dawn+Frontier bestiary: Frontier 3 real rows
    discovered-only; Dawn absent in tree (no content/world/dawn —
    pin verifies) honest-empty, missing sources named, none invented.
12. AR-14 e2573bfc75 prim Presents S6: prim-site inventory parsed
    from real ContinentStream.cs + GeographyRuntime.cs text
    (literal PrimitiveType sites by type/file/line; dynamic hill
    prim counted, type never guessed), replacement plan caller
    mapping validated via AR-12 resolver (blocked_pending excluded,
    missing/unmapped named, no fallback), zero scene edits,
    editor placement proof-blocked-editor.

Proof: B12 pins+hello 39/39; checkpoints 5/10/12 pins rc0 (hello
rc0 at 10/12 and in final 39; checkpoint-5 hello initially failed
on missing ws before symlink, then green in final run);
regressions 40/40 (SY-C31, SY-G08, WF-W24, CI-08, SY-C25, AR-12,
SY-C26, SY-C27, CP-W12, dungeon-domain 10/10 within);
fail-before byte-copy 3/3 (hollow-warden, creative-throwables,
prim-replacement: rc1 broken -> rc0 restored, sha256-identical);
175-flag parity script-verified JS+C# (163+12 new, all OFF; only
cf.anim.locomotionPolish + cf.net.livingHub true both sides);
C# structural: 25 .cs touched balanced, 24 new meta guids unique;
EditMode proof-blocked-runner.
