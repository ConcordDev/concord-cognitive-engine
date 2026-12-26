# Game Design — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** prototype a small game before you build it: write the one-page design, block out levels, model the economy, branch the story, play the level right there, and send each piece to the engine you will build it in.

## 0. Intake

Lenses in the merge map's row: `game-design` (home), `game`.

**Why the brief saw 0 actions and a 4-line page.** The domain file is `server/domains/gamedesign.js` (no hyphen), but every action in it registers under the string `game-design`, so a count by file stem finds none. `app/lenses/game/page.tsx` is a 4-line re-export of `components/game/GameApp.tsx` (1,689 lines). `app/lenses/game-design/page.tsx` (120 lines) mounts `GameDesignSection.tsx`: a project roster and 14 tabs (Design Doc, Mechanics, Loops, Entities, Levels, Narrative, Assets, Animation, Behavior, Play & Test, Collab, Analysis, Asset Studio, Creature Studio).

| Domain or surface | Actions | Keep / merge / move / drop |
|---|---|---|
| game-design core (projects, GDD, mechanics, entities with fields and enums, levels with tile, object and IntGrid layers, autotile, collision, loops, narrative graph, balance report, export, dashboard) | 65 | **Keep** as the core. Per-user stores, honest failures, real validation |
| game-design play and test (`runtime-compile`, `playtest-record`, `-list`, `-clear`, `-report`) | 5 | **Keep and deepen.** The runtime is a real keyboard-driven greybox platformer, but see Fix before ship |
| game-design Godot channel (`playtest-enter`, `-exit`, `-status`, `scene-save`, `scene-load`) | 5 | **Keep.** No web caller; they serve the Godot gateway's `design_command` allow-list in `server.js` |
| game-design assets, animation, behavior (`asset-*`, `animation-*`, `behavior-*`) | 19 | **Keep**, and the runtime must use them, or they are only records |
| game-design collab (`collab-open`, `-join`, `-push-op`, `-poll`, `-close`) | 5 | **Rebuild or hide.** Today it is a shared note log, not shared editing |
| game-design legacy calculators (`mechanicsAnalysis`, `playerFlow`, `monetizationModel`, `narrativeBranch`) | 4 | Keep the first three as labelled calculators in Balance. **Drop** `narrativeBranch` from the UI (`narrative-graph` does more from real data) |
| game-design Concordia builder (`building-publish`, `building-remove`, `building-list-mine`, `asset-fuse`) plus the Asset Studio and Creature Studio tabs | 4 | **Move to Concordia.** They spawn buildings into the live world and mint creature blueprints; Foundry's `BuilderStudio.tsx` already calls the same `building-publish` with the Asset Studio payload, and `creatures` already moves to Concordia |
| game calculators (`balanceCheck`, `economySimulate`, `levelCurve`, `dropRateCalc`, in `GameDesignLab.tsx`) | 4 | **Merge** into Game Design's Balance room. These are design tools |
| game playtest sessions (`complete`, `claim`, `levelup`, `simulate`, `resolve_turn`, `balance` in `server.js`) | 6 | **Drop from the shelf** (domain stays). They roll a seeded die for a session with no designed game behind it; `balance`'s level table repeats `levelCurve` |
| game Habit Hub (`task*`, `streakSummary`, `party*`, `cosmetic*`, `reward*`, `reminder*`, `challenge*`, `xpLogList`, `playerProgress`) | 30 | **Move out.** A Habitica clone for real-life habits, not game design (see below) |
| game `live_trivia` (`curated-free-apis.js`) and the Target Blitz mini-game | 1 | **Move to Concordia** as play |
| game profile, achievements, challenges, leaderboard, quest complete (`/api/game/*`, 5 REST routes) and the Quests tab | routes | **Move to Concordia** with `quests` and `achievements`. XP here is earned from DTUs and council votes: a player layer over Concord itself |
| game Feed tab (`GameFeed.tsx`, r/Games from Reddit) | 0 | **Drop.** News about games is not a design tool |

Totals: game-design 107 actions in `gamedesign.js`; game 41 (34 in `game.js`, 6 in `server.js`, 1 in `curated-free-apis.js`) plus 5 REST routes.

**Main finding: `game` is not a design tool.** Its users are players: people earning XP for using Concord, keeping habits with gold and avatar cosmetics, joining parties and challenges, playing trivia and an aim game. Only its four calculators serve a designer. So Game Design keeps `game-design` and takes the calculators; the rest of `game` leaves.

**Where `game` goes and the count.** `game` moves into Concordia beside `quests` and `achievements`, which already move there: the player profile, achievements, leaderboard, quests, trivia and Target Blitz become Concordia's player systems. Habit Hub is a proposal for the owner: its tasks, streaks and reminders fold into Mind's habit tracking (Mind keeps wellness habits, so today there are two habit stores), and its gold, cosmetics, parties and challenges go to Concordia with the rest. The shelf count stays **164**: `game` leaves the Game Design row (merged becomes −77) and joins the moves into Concordia (−26). Game Design becomes 1 → 1 plus the calculators.

**Fix before ship:**
- **"Collaborative real-time level editing" edits nothing.** `collab-push-op` appends ops to a log that no code applies to a level; a collaborator cannot load the owner's level (`level-get` reads only the caller's own levels); the panel only sends text notes. `collab-poll` has no participant check, so anyone holding a session id reads the log and every participant's user id. Session ids come from `Date.now()` plus six `Math.random` characters. Relabel as "Session notes" or hide until shared levels are real.
- **Playtests are narrower than claimed.** The runtime draws enemy and NPC actors but they never move, collide or hurt; entity health, damage and speed, behaviors, animations and imported sprites are not used in play (`gdCompileRuntimeScene` sends tiles, collision, spawn and actor boxes only); `damageDealt` is always sent as 0. `playtest-report` gives "too-easy" or "too-hard" from a single run with no minimum. The capability map's "~100% parity" and "designs games thoroughly and runs them" overclaim and should be rewritten from the role walk.
- **XP and the leaderboard can be self-minted.** A user creates any number of quest artifacts worth up to 2,000 XP each, marks them complete, and `/api/game/leaderboard` ranks everyone by it. `challengeProgress` accepts any `amount`, so the first caller wins and takes the prize XP. The leaderboard lists other accounts' raw user ids. These move with `game` but must be fixed wherever they land.
- **Two XP systems.** Habit Hub levels use `level × 200` XP; the dashboard header uses DTU and vote counts with a square-root curve. Both show on one screen with different levels.
- **Delete leaves orphans.** `game-delete` clears the project and 4 of the 16 other per-user stores (GDD, mechanics, entities, levels); loops, narrative, enums, custom tiles, autotile rules, assets, animations, behaviors, playtests and collab sessions stay behind.
- **Assets live inside lens state.** `asset-import` stores up to 4 MB data URLs in `STATE.gameDesignLens`, saved with every state save, instead of `POST /api/artifact/upload`; linked assets hotlink any http(s) URL.
- **Exports are a textarea.** `game-export` and `level-export` print JSON on screen, with no download, in a home-made shape (neither Tiled nor LDtk). `game-export` leaves out assets, animations, behaviors and playtests. There is no import of any kind.
- **Money in a design tool.** Asset Studio lists a blueprint for a CC price through `list-on-marketplace`, though its own header says there is no priced listing. Payments wait: hide the price form (it moves to Concordia anyway). `monetizationModel` projects revenue from a fixed lifetime-value table; label it as a rough calculator with its assumptions shown.
- **Keyboard capture.** During a run the runtime listens on `window` and blocks Space and the arrow keys for the whole page (inference: text fields lose them too). Scope it to the focused canvas.
- **Dead and shared code.** `components/game/GameStudio.tsx` (1,503 lines, a copy of GameApp) and `GameDevRepos.tsx` are not mounted anywhere. GameApp mounts `RealtimeDataPanel`. The game-design page's floating button uses inline rgba and the platform `font-vault`.
- **Stale notes.** `gamedesign.js` and migration 458 say `gameDesignLens` is not on the snapshot list; it is (`lib/lens-state-persistence.js`, `lib/lens-record-store.js`). The `game_designs` table is then a second store for titles; keep one.

Duplicates: two balance toolkits (`game`'s calculators and sessions, `game-design`'s `balance-report` and `loop-analysis`); `balance` and `levelCurve`; `narrativeBranch` and `narrative-graph`; `tile-palette` and `tile-list`; `level-paint` and `level-paint-batch`; two title stores; two habit stores (game and Mind); `GameStudio.tsx` and `GameApp.tsx`.

Plans that disagree: `lib/lenses/lens-status.ts:143` sends `game` into a Studio super-lens and `:904` sends `game-design` into `game`. This sheet follows the merge map and the code: `game-design` is the home, `game` goes to Concordia.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Solo indie designer | Notion GDD template, a one-page design doc | Pitch the game | An idea and a jam theme | A one-page design a collaborator or publisher reads | GDD from a template, sections reordered, exported as Markdown and PDF that open elsewhere |
| Solo indie designer | Tiled, LDtk | Block out a level | The design doc | The level loads in their engine | Tile, IntGrid and object layers, autotile, entity fields; Tiled JSON opens in Tiled with layers intact |
| Solo indie designer | GDevelop and Construct preview | Play the level and tune it | A blocked-out level | A level a friend can finish | Plays with keyboard or gamepad; enemies move and hurt; runs recorded; completion rate and deaths per level |
| Solo indie designer | itch.io HTML5 page | Let a friend playtest | A tuned level | The friend plays from a link, signed out | Share link plays in a browser; the friend's run lands in the designer's report |
| Systems designer | Machinations | Find where the economy breaks | Gold sources and sinks on paper | Numbers to put in the engine | Loop model with sources, drains and converters simulated over time; a hand-checked case matches; table exported as CSV |
| Systems designer | A balance spreadsheet | Set the XP curve, drop rates and unit costs | Rough numbers | A tuned table in the build | Level curve, drop odds with pity, unit power and cost; CSV out |
| Narrative designer | Twine, Ink | Write a branching story | Story beats | The story runs in Twine or the engine | Nodes, choices and endings; reachability shows no orphan or dead end; Twee 3 export opens in Twine |
| Two-person team | LDtk with a shared file | Edit one level together | Two laptops | Both people's edits in one level | Shared level, presence, edits from both land; a non-member is refused |

Real devices and outside services: a laptop keyboard at 1280 to 1920 px for editing; a USB or Bluetooth gamepad for playtests (owner tests); Tiled, Twine and Godot installed on the owner's machine for the round-trip checks; a phone at 390 px only to read the GDD and the playtest report.

Won't do: build native or console releases, or replace Godot, Unity or GameMaker (we export data those engines read); 3D world building (that is Concordia's builder); sell games, assets or blueprints (payments wait, money work is off); generate levels or stories with AI; monetization forecasts presented as real ("rough calculator, your numbers will differ" on every result).

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Pitch · write | Design doc | Must | sections with headings, reorder, Markdown body, pillars and scope fields | one-page GDD template (pitch, audience, pillars, core loop, scope, risks) | `gdd-add`, `gdd-update`, `gdd-delete`, `gdd-reorder` | reorder survives reload; Markdown out matches the screen |
| Pitch · project | Project roster | Must | create, rename, genre, platform, pitch, delete with confirm | genre starter templates | `game-create`, `game-update`, `game-delete` | delete leaves no row in any of the 17 stores |
| Level · paint | Tile editor | Must | brush, rectangle, fill, erase, eyedropper, layers (tile, object, IntGrid) with opacity, order, duplicate, undo and redo | greybox tile set, one starter tileset image | `level-*`, `level-paint-batch`, `level-fill-layer`, undo **to build** | 200 strokes then undo 200 returns the empty level |
| Level · rules | Autotile | Must | IntGrid value to tile rules, regenerate | rules for the starter tileset | `autotile-rule-*`, `level-autotile` | painting IntGrid walls fills edge tiles |
| Level · entities | Entities with typed fields and enums | Must | kind, stats, custom fields (int, float, string, bool, enum, colour), place on object layer | player, enemy, pickup presets | `entity-*`, `entity-field-*`, `enum-*`, `level-object-*` | editing an entity keeps every placed instance linked |
| Level · size | Level size | Expected | up to 256 by 256 (today 64 by 64), tile size 8 to 64 | none | `level-resize` | resize smaller asks about objects outside |
| Play · run | Runtime | Must | keyboard and gamepad, enemies that move by their behavior, damage and health, pickups, exit, sprites and animations from the project | one starter level that plays | `runtime-compile` extended with behaviors, animations, assets | an enemy with speed 2 patrols and costs the player health |
| Play · measure | Playtest report | Must | runs, completion, deaths, time, heat map of deaths per tile, per level, minimum runs before a verdict | none | `playtest-record`, `-list`, `-report`, `-clear` | 1 run says "too few runs"; 10 runs give the hand-counted rate |
| Play · share | Playtest link | Expected | link that plays signed out, runs credited to the designer, revoke | none | **to build** | signed-out run appears in the report; revoked link refuses |
| Systems · loop | Economy model | Must | sources, drains, converters, pools, gates, step simulation with a chart | three example loops (gold, energy, crafting) | `loop-*`, `loop-analysis`, `economySimulate` extended **to build** | 3-node loop matches a hand-worked 10-step stock |
| Systems · tables | Balance calculators | Must | level curve, drop odds with pity, unit power and cost, flow, monetization (labelled rough) | none | `levelCurve`, `dropRateCalc`, `balanceCheck`, `playerFlow`, `monetizationModel`, `balance-report` | 5% drop: 90% odds at 45 tries, as hand-computed |
| Story · write | Narrative graph | Must | start, scene, choice and ending nodes, labelled links, reachability, orphan and dead-end lists | none | `narrative-node-*`, `narrative-link-*`, `narrative-graph` | an unlinked node shows as orphan |
| Out · engines | Exports | Must | download Tiled JSON (.tmj), project ZIP, GDD Markdown, Twee 3, balance CSV | none | `level-export`, `game-export` extended **to build** | each file opens in Tiled, Twine or a spreadsheet |
| Team · edit | Shared level | Expected | invite by account, roles, live edits applied, presence | none | collab rebuilt on shared levels **to build** | B's paint shows on A's level; outsider refused |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and this PR's A pitches: not The Light Table's backlit drawing desk, not The Production Office's slates and stripboard, not The Cork Wall's pinned cards, not The Binder's trading cards, not the graph paper of The Notebook or The Calc Pad.

**A. The Prototype Box (recommended).** A tabletop designer's prototype on playtest night: a kraft-paper box with a hand-lettered lid, a slate neoprene playmat with a printed square grid where the level is laid out, a bag of wooden cubes, and a pencil scoresheet. It says "this is a prototype, try it and change it", which is the job.
- **Signature: the score track.** Round the edge of the mat runs a numbered track. When the server records a playtest run (`playtest-record` returns the run), one wooden cube drops onto the next space: a lilac cube for a finish, a pencil X for a death, an empty square for a quit. When `playtest-report` returns, its verdict is pencilled onto the scoresheet with the run count beside it. Nothing drops before the server answers.
- **Palette family:** kraft cardboard tan, neoprene slate, birch-wood natural, scoresheet off-white with pencil grey; **lilac** (a dyed wooden cube) as the only action colour. Greybox tile colours stay inside the mat as data, never as buttons.
- **Type:** Lilita One for the box lid, room names and project titles; Plus Jakarta Sans for controls; Reddit Mono for coordinates, tile ids, counts and balance tables.
- **Check at pitch:** nearest colour neighbours are Messages' tube violet (saturated, on frosted glass) and Council's curtain plum (dark, red-leaning); keep lilac pale, grey and slightly blue, with ink-black text on it. Nearest concept neighbours are The Cork Wall and The Recipe Tin (paper craft): no index cards, no pins, no tin. The playmat grid is printed on rubber, not ruled paper.

**B. The Arcade Cabinet.** A developer's cabinet with a CRT, a lit marquee and a high-score table. Signature: a run enters the high-score table only when the server records it. Risk: neon on black is the platform's old look and sits near ConKay's HUD, pixel type is hard to read in a long design doc, and it speaks to players more than designers.

**C. The Level Sketchbook.** A designer's spiral sketchbook of dungeon maps in pencil and marker. Signature: a level page is inked over its pencil when `runtime-compile` succeeds. Risk: pencil on squared paper is close to The Notebook (chat) and The Calc Pad (engineering), and hand lettering sits near The Light Table's pencil notes.

## 4. First ten minutes and defaults

First open: "What are you making?" with four tiles: platformer, top-down, puzzle, story game. The pick makes a project from that template: the one-page GDD headings with empty bodies, one 20 by 14 level with a floor, a player spawn, an exit and one chest, and a player entity. No made-up story or stats. Then three buttons: **Play it**, **Edit the level**, **Write the pitch**. Play it works in the first minute, and that first run is the first cube on the track.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| New project | title typed | genre template | Roster, opened | Design doc, first section |
| New level | "Level <n>" | 20 by 14, Background, Foreground and Objects layers, greybox tiles | Levels | brush on Foreground, Grass |
| New entity | "Enemy <n>" | enemy, health 10, damage 1, speed 1 | Entities | name field |
| Place an entity | entity's name | object on the Objects layer at the clicked cell | the level | the object, fields open |
| New story node | "Scene <n>" | scene; first node is start | Narrative | text field |
| New loop | "<resource> loop" | one source, one drain | Balance | the source |
| Play | level name | design level stays untouched | Play & Test | the canvas, focused |

Empty states: Levels with none says "Make a level and paint the floor, then press Play." Playtest report with no runs says "Play the level once and the result lands here." Narrative with none says "Add a start scene, then link choices to it." Every calculator result shows its formula and "rough calculator" where it projects.

Selection rules: the open project and level stay open across rooms; the camera never jumps after a paint, undo or play; leaving Play returns to the same view and brush. The site music bar is muted while a run is playing (inference: the shared footer player exists on every lens per the Dec 17 walks).

## 5. Data, in and out, edges

Save: a real project is 10 to 40 levels of up to 256 by 256 cells with 3 to 6 layers (about 400 KB per large level as JSON) and 50 to 300 assets. Assets go through `/api/artifact/upload` and are linked by id, so state saves stay small. Paint strokes batch through `level-paint-batch`; when the server is busy the stroke stays drawn, marked "saving", and retries with backoff. Old levels already normalise on read (`gdNormalizeLevel`); keep that.

| In / out path | Round-trip test |
|---|---|
| Level out as Tiled JSON (.tmj), back in | opens in Tiled with layers, objects and properties; re-import matches cell for cell |
| Level in from an LDtk project (.ldtk) | IntGrid, entities and enums land (inference: the LDtk-shaped stores map one to one; confirm on a real file) |
| Project out as ZIP (JSON plus assets) and back in | a new account imports it and plays the same level |
| GDD out as Markdown and PDF | headings in order, opens in Notion and a PDF viewer |
| Story out as Twee 3 and JSON | Twine opens it and plays every ending |
| Balance tables out as CSV | totals match the screen |
| Sprites and sound in (PNG, WebP, WAV, OGG) | upload, preview, used in play, download unchanged |

| Job | Edge case | Test or reason |
|---|---|---|
| Level | resize smaller with objects outside | asks, then moves or removes them, never drops silently |
| Level | custom tile deleted while painted | cells show "missing tile" and keep the id |
| Level | two tabs painting one level | last stroke wins per cell, and the other tab refreshes |
| Play | no spawn or no exit | Play explains what is missing, does not start |
| Play | run left in a background tab | paused, recorded as quit only when closed |
| Report | one or two runs | "too few runs" until 5 |
| Story | a cycle with no ending | flagged as a loop, not an error |
| Balance | NaN, negative or 1e999 inputs | refused in words, nothing written |
| Delete | project with assets | every store and uploaded asset link removed |
| Privacy | second account reads a level, session or report | refused |

## Build plan

1. Owner picks the identity, approves moving `game` to Concordia (and Habit Hub's habits to Mind), and approves moving Asset Studio and Creature Studio to Concordia's builder.
2. Honesty fixes from section 0: relabel or hide Collab, minimum runs on the report, hide the CC price form, label the rough calculators, scope the keyboard to the canvas, complete the delete cascade, delete `GameStudio.tsx` and `GameDevRepos.tsx`, fix the stale notes and keep one title store.
3. Assets through `/api/artifact/upload`, with a one-time move of existing data URLs.
4. Runtime depth: behaviors, enemy movement and damage, sprites and animations, gamepad, death heat map.
5. Out and in: Tiled JSON, project ZIP, GDD Markdown and PDF, Twee 3, CSV, then LDtk import.
6. Balance room: `game`'s four calculators beside `balance-report`, `loop-analysis` and a stepped economy simulation.
7. Rooms: Design doc, Levels, Entities, Story, Balance, Play. No shared chrome; the page stays a thin mount.
8. Redirect `/lenses/game` to its Concordia room once that exists; no domain deleted.
9. Builder walk on a laptop with a gamepad, then a role walk as a solo designer taking a platformer from pitch to a level a friend finishes, with exports opened in Tiled and Twine.

Reuse: all of `gamedesign.js` (107 actions, 83 server tests across two parity files); `GdLevelPanel`'s canvas editor and batched painting; `GdRuntimePanel`'s physics; `GdNarrativePanel` and `narrative-graph` reachability; `GameDesignLab.tsx`'s calculator forms; the Godot `design_command` channel; `lens-state-persistence.js`.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
