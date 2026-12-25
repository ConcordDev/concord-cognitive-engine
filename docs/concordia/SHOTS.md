# AR-P15 shot-gate program

Shot list + reference per milestone, from CONCORDIA_PLAN §3 milestone
table and §12 AR-SHOT-* rows. Capture tool exists
(`Editor/Aura/AuraShots.cs`, Game View → `~/.zuko/aura-shots/<id>.png`);
numeric grading is `scripts/concordia/shot-grade.mjs` (mean luminance,
near-black share, thirds framing energy; P6 PPM or raw RGBA).
**Judgement is Ramaj/editor seat** against the reference plate — the
grader reports numbers and flags (very_dark / blown_out /
mostly_near_black / flat), never a visual pass.

| Milestone | Shots (plan-named) | Reference | Gate |
|---|---|---|---|
| M0 | GATE-0 boot shot | Court spawn | P0-12 editor session |
| M1 | SHOT 01 Court; SHOT 02; SHOT 04 | north-star plate (SHOT 01) | GATE-1 |
| M2 | SHOT 03 arena fight; SHOT 10 gore (steel world); SHOT 11 forge craft → server inventory | combat/forge plates | GATE-2 |
| M3 | SHOT 12 market street, live stores; SHOT 05 Crown Road; SHOT 07 Seven Spokes Inn interior | Hub plates | AR-SHOT-HUB (SHOT 12 + 05 + 07) |
| M4 | Sundering + Ruins region shots; SHOT 13 Hollow Warden boss | land plates | AR-SHOT-SUND / AR-SHOT-RUINS |
| M5 | Tunya, Crime, Grid, Frontier, Dawn, Crucible, Sere region shots | land plates | AR-SHOT-TUNYA, AR-SHOT-CRIME, AR-SHOT-GRID, AR-SHOT-FRONT, AR-SHOT-DAWN, AR-SHOT-CRUC, AR-SHOT-SERE |
| M6 | SHOT 14 two clients, one party dungeon | — | GATE-6 |
| M7 | SHOT 06/08/09 + raid shot | density plates | GATE-7 |
| M8 | SHOT 01–09 on Q-Web2 and Q-Desktop side by side | bible/CINEMATIC.md | GATE-8 |

Rules: no T-pose in any milestone shot (plan §7); a shot is taken on
the exact final build, fresh load; numbers from shot-grade.mjs are
attached to the shot, the eye decides. SHOT 02/04/06/08/09 subjects are
named only by number in the plan — their subjects are Ramaj's to name
in bible/CINEMATIC.md, not invented here.
