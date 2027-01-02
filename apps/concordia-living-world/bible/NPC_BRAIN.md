# NPC_BRAIN

**Status:** Browser PARTIAL · Unity LIVE (2B via `/unity-ws` `dialogue:request`)  
**Authority:** Concord  
**Source:** `server/lib/npc-day.js`, `npc-interruptions.js`, `npc-simulator.js`; `src/game/npc-life.ts`; Unity `NpcLife.cs`

## LIVE

**Concord (the authority).** Everyone in a world has one standing day of eight three-hour stops, each a real building: the day written for them in `content/`, or their trade's (`server/lib/npc-day.js`). The server walks them through it on the world clock, 24 real minutes to a day, phase 0 at midnight, the same hour `WorldClock.BindKernelClock` draws. It carries on while nobody is there. `world:snapshot` and `npc:residents` list the written cast first, with what each is doing now; `npc:activity-batch` names who went on to their next stop, with the place and its x and z.

What players do breaks into it (`server/lib/npc-interruptions.js`). Each break has a reason and an end, sent at once in `npc:activity-batch` as `reason`:

| Happens | The one it happened to | Others |
|---|---|---|
| Attack | `hide`: home, or away, 6 hours. Fighters stand | The two nearest guards `answer`; people within 30 m `get_away` |
| Killing | | Family and friends `mourn` where it happened, 12 hours; guards and witnesses as above |
| Theft, break-in | `take_stock` at the spot, 3 hours | The two nearest guards `answer` |
| A gift they like, being defended | `thank` | |
| Talk | `talk`: stays put for the hour | |

Then they go back to wherever their day has got to. Immortals answer and never run.

**Clients.**

TS `NpcBrain`: home, job, need, faction, trust, fear. Hour schedule: sleep / work / eat / scheme / hide / gather. Heat can send NPCs to rival settlement.

Unity `NpcLife` now walks that hour schedule against `WorldClock.Hour`: sleep at home, work at a `BuildingPlace` (or spawn post), eat at midday, gather in the evening, flee nearby steel. Visible activities: merchant `open`, guard `patrol` (post change / leave town), `deliver` with a crate, pair-talk, **hail the player** when close (`GuestNpc.hailed`), enter a building (`inside`). Pillars stay `pinned`. Talk (E) pauses the schedule; nearby NPCs can pause each other. REAL / BULK / VIRTUAL LOD. Talk also asks Concord 2B (`ConcordClient.AskTwoB` → `dialogue:request`); Convai uses that same provider. Scheme/hide-from-heat still live only in the TS brain.

## TARGET

Radiant-style GOAL → CONSTRAINTS → KNOWLEDGE → 2B DECISION → CONCORD VALIDATION → WORLD EFFECT.

LOD L0 decorative … L5 2B+memory. Distance is one factor, not the only.

## Gap

Unity still walks `NpcLife`'s own hour schedule and places residents itself; it should follow the stops and reasons above instead. Needs / trust / fear / schemes are not yet Unity state. Drive those from Concord L1 ticks when the gateway is up. Heat sending people to a rival settlement is TS only.
