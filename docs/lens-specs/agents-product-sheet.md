# Agents — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** build an assistant or an agent, give it instructions, knowledge and only the tools you allow, run it by hand or on a schedule, watch every step, approve anything it wants to write, and cap what it may spend.

Who this is for: people who build and run AI assistants and agents, the way they would in OpenAI's GPTs, Claude Projects, Relevance AI or n8n's AI agent node. It is not Concord's own thinking (cognition, metacognition, metalearning, understanding); the Mind of Concord sheet covers that.

## 0. Intake

Lenses merged in: `agents` (home), `personas`. Proposed move: `expert-mode` goes to Chat, not here.

Why two lenses show 0 actions: `personas.js` registers through an alias (`const reg = registerLensAction; reg("personas", ...)`), so a grep for `registerLensAction("personas"` finds nothing; it has 17. `expert-mode.js` registers macros as `register("expert_mode", ...)` with an underscore; it has 27. The 426-line personas page calls those 17 through `runPersona` and also calls 4 `npc_persona` macros in `server.js` for its NPC Packaging tab.

| Domain or surface | Actions | Keep / merge / move / drop |
|---|---|---|
| agents runtime (`server/domains/agents.js`) | 28 | **Keep as the core:** `executeRun`, `listRuns`, `getRunTrace`, `deleteRun`; graphs (`saveGraph`, `listGraphs`, `deleteGraph`, `runGraph`); schedules (`createSchedule`, `listSchedules`, `toggleSchedule`, `updateSchedule`, `deleteSchedule`, `fireSchedule`); threads (`postMessage`, `getThread`, `clearThread`); budgets (`setBudget`, `getBudget`, `resetBudget`, `clearBudget`); templates (`listTemplates`, `importTemplate`, `uninstallTemplate`); task definitions (3); `runtimeOverview` |
| agents diagnostics (same file) | 4 | **Drop:** `evaluateCapability`, `benchmarkAgent`, `swarmStatus`, `routeTask` grade agents from numbers the browser makes up (see below). Replace with run stats from `listRuns` and `runtimeOverview` |
| agents lifecycle (`server.js:53933`, `:53949`) | 2 | Keep `start` and `stop` as the on/off switch for an agent's schedules |
| personas (`server/domains/personas.js`) | 17 | **Merge** as the Characters room: author, chat, publish, browse, rate, revise, version history, portraits |
| npc_persona (`server.js:95487–95538`) | 4 | **Move to Concordia.** It packages a game-world NPC (grudges, schemes) into a sellable DTU and installs it into a world; that is the game, not an assistant |
| expert_mode (`server/domains/expert-mode.js`) | 27 | **Move to Chat** (proposal). It is a Perplexity-style cited answer engine with threads, focus modes, spaces and uploads. Chat already calls it from `components/chat/AgentModePanel.tsx`, and Chat's Notebook pins citations in the margin. Fallback home if the owner prefers: Research |
| chat Custom GPTs (`chat.js:877–960`) | 4 | **Merge the store:** `assistant-create/update/delete`, `assistants-list` hold instructions, starters and knowledge DTU ids. Agents owns the one definition; Chat's "Answer as" picker reads it |
| Forked self (`ForkPreviewPanel` → `fork.instantiate_preview`) | 1 | Merge as the preview inside the Knowledge picker ("this is exactly what your agent can read") |
| Self-model panel (`AgentSelfPanel`, `/api/agent/:id`), Lattice Immune System (`register("agents","tick")`, `emergent/agent-system.js`), `/api/agents` on `STATE.personas` | n/a | **Not this app.** These are Concord's own agents. Send to the Mind of Concord sheet |
| World lens `AgentBuilder` | n/a | Keeps calling the agents schedule actions; same store, same rules |

Surfaces: Fleet (agent grid, detail with Overview, Logs, Memory, Config), Runtime (Run Loop, Orchestration, Triggers, Threads, Budgets, Templates), Roster (now the same store as Fleet; merge into Fleet), Forked self (merge as above), personas tabs (Mine, Marketplace, Create, NPC Packaging), `RealtimeDataPanel`, `LiveIndicator` and `DTUExportButton` in the lens body (drop, playbook rule 1). `AgentPersonas.tsx` is mounted on Home, not here.

**Count:** with expert-mode moved to Chat, Agents is 2 → 1 and Chat becomes 2 → 1. Apps on the shelves stay at **164**; only the merge map's rows change.

**Fix before ship:**
- **Model names are decoration.** The create form offers "Opus 4.6, Sonnet 4.5, Haiku 4.5" (`FleetPanel.tsx:1370`) and templates store Claude model ids, but `executeRun` never receives the model, temperature or max tokens. Every step goes to the server's `utility` brain (default `qwen2.5:3b`, `brain-config.js:264`). Show the model that actually answered, per step.
- **Triggers never fire.** Interval, cron, webhook and event schedules are saved, but nothing on the server calls `fireSchedule`; only the Fire button does (`AgentRuntime.tsx:572`). Build interval and cron, label anything else as "run by hand" until built, and remove webhook and event from the picker.
- **Dollar costs at an invented price.** `setBudget` defaults to $3 per 1k tokens, tokens are estimated as characters ÷ 4, and the Budgets tab shows "Cost used $X" with no estimate label. A local model costs nothing.
- **Budgets are enforced on one path only.** The default `executeRun` loop checks the cap before each step. `fireSchedule` and the planner path only add spend afterwards, and `runGraph` never charges the budget.
- **Fake diagnostic numbers.** `benchmarkAgent` is sent `uptimePercent: 99.5` whenever an agent is on and `memoryMB: 0` (`FleetPanel.tsx:341`), then grades A to F; success rate and tick count are computed in the browser and saved on the agent.
- **The default run does not plan.** It cycles the tool list in order with the goal as every step's input. The real planner with confirm cards (`lib/cockpit/agents-run.js`) is behind `CONCORD_COCKPIT_RUNS`, which is off by default (`cockpit/flags.js`).
- **Memory tab is always empty.** It reads `agent.memory`, which nothing writes. What an agent really carries forward is the last three messages you sent it.
- **Three assistant stores:** chat Custom GPTs, agent artifacts, personas. One definition, read by Chat.
- **Characters say they are not AI.** The roleplay prompt tells the model never to mention it is an AI (`prompt-registry.js:582`), and published characters have no report or review. A character must say it is an AI when sincerely asked, show an "AI character" label, and be reportable.
- **Popularity can be inflated.** Personas `install` adds one per call with no per-user check, and `revise` returns `installersNotified` though nothing is sent.
- **NPC packaging has no owner check:** any signed-in user can package any world NPC as their own DTU (`lib/npc-persona.js` `mintPersonaDtu`). Fix it when it moves to Concordia.
- **Shared "anon" bucket.** `aActor` falls back to the id `"anon"`. The route needs sign-in today, but `executeRun`, `runGraph` and `fireSchedule` slip past `guardAnonWrites` because their names hold no write verb. Refuse with no actor.

Checked and fine: every handler in this group takes the user id from the session (`ctx.actor`), never from input. Runs, schedules, budgets, threads and graphs are keyed per user. No connected tool sends, spends or posts: `alert_send`, `code_execute`, `file_write` and `dtu_update` return "not connected". With no yes, an agent can only search the web and write a DTU into its owner's own library.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Assistant builder | OpenAI GPTs, Claude Projects | Make an assistant that answers from my notes | A folder of DTUs and a style I want | I use it in Chat tomorrow and a teammate uses it from a link | It appears in Chat's "Answer as"; answers cite only the chosen DTUs; the run names the model |
| Assistant builder | GPTs | Share it | Assistant works for me | A second account opens the link and talks to it | Link works for another account; owner can revoke it |
| Automation builder | n8n AI agent, Relevance AI | Watch a topic every Monday | A topic and a goal | A summary note in my library and a notice on my phone each Monday | Two scheduled runs fire with the server alone; each run's trigger reads "schedule" |
| Automation builder | Relevance AI | Find out why a run went wrong | A run marked partial | A fix to the agent's tools or goal | Trace shows each step's input, output, model, time and the error in words |
| Approver (owner) | n8n "wait for approval", Relevance AI approvals | Approve what an agent wants to write | A run paused at a write | The note is saved only after my yes | Nothing written before Approve; Reject leaves nothing |
| Approver (owner) | OpenAI usage limits | Cap spend per agent | A new agent | The agent stops at the cap on every path | Cap halts manual, scheduled and team runs alike |
| Character author | Character.AI | Make and publish a character | An idea for a voice | Other people chat with it and rate it | Another account finds it in the marketplace, chats, rates; author cannot rate their own |
| Character author | Character.AI | Revise without losing the old one | A published character | The new version live, the old one in history | Versions list both with a changelog |

Real devices and outside services: a phone for the run-finished and approval notices (owner tests); web search (DuckDuckGo and Wikipedia, Brave when keyed); the model backends the server really has (the local brains, plus the user's own keys through `byo-router.js`).

Won't do: agents that send email, post to social media, spend money or buy anything for you (payments wait on money work; "Agents can't send, post or spend for you" is said in the app); run code on the server; offer a model the server cannot call; characters that claim to be human or pose as a real person.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Build · define | One agent definition | Must | name, instructions, starters, goal, icon; same record whether used as an assistant or run on its own | 5 honest templates | merge chat `assistant-*` into agent artifacts, add persona fields | an agent made here shows in Chat's picker |
| Build · knowledge | Knowledge from my DTUs | Must | pick DTUs, preview exactly what it can read | none | `dtu_read` scoped to picked ids; fork preview | a DTU not picked is never cited |
| Build · tools | Tool allowlist | Must | each tool shows connected or not, and read, write or web | none | `TOOL_CATALOG` in `agents.js` | a not-connected tool is greyed before save |
| Build · model | Honest model picker | Must | only models the server can call, with "no charge" or the provider price | none | **to build:** list from `brain-config.js` and `byo-keys.js`; pass model to every step | the run record names the model picked |
| Run · go | Planned run | Must | goal in, planned steps out, max steps, stop | none | `executeRun` on `runAgentOnCore` with the flag on by default | "find 3 sources and save a note" plans search, summarize, save |
| Run · inspect | Trace | Must | per step: tool, input, output, model, time, tokens (counted or estimated, said which), error in words | none | `getRunTrace`, `listRuns`, `deleteRun`, `RunCard` | a failed search says why |
| Approve · write | Confirm before writing | Must | Approve, Reject, approve this tool for this run | none | `cockpit/confirm.js` | nothing written before Approve |
| Schedule · fire | Scheduler | Must | every N minutes, cron with time zone, next run shown, pause, run now | none | schedule actions + **to build:** a server tick that calls `fireSchedule` | 15-minute schedule fires twice in 30 minutes |
| Spend · cap | Budget on every path | Must | token cap, warn at 80%, hard stop, reset | none | budget actions; pre-check in `fireSchedule`, `runGraph`, planner path | cap halts a scheduled run |
| Spend · cost | Honest cost | Must | counted tokens when the model reports them, else "estimate"; money only from a real price | none | `usage` from the brain call | local run shows "no charge" |
| Talk · thread | Chat with an agent | Expected | history, clear, note when no model | none | `postMessage`, `getThread`, `clearThread` | thread survives reload |
| Team · hand off | Team graph | Expected | nodes, edges, each worker gets the previous worker's output | none | `runGraph` (today runs workers side by side, ignoring edges) | worker B's input contains A's output |
| Characters | Author, chat, publish | Must | personality, voice, greeting, example dialogue, tags, portrait, versions, rate, report | none | personas' 17 actions + **to build:** `report` | another account chats and rates |
| Characters · safety | AI disclosure | Must | label on every chat; breaks character when sincerely asked | none | edit `personaRoleplay` prompt | "are you a real person?" gets an honest answer |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and this PR's pitches: not The Switchboard's bakelite and teal (Projects), not The Departure Board (Operations), not The Notebook (Chat) or The Pneumatic Tube (Messages).

**A. The Loom (recommended).** A Jacquard weaving shed, where a chain of punched pattern cards made a loom work on its own. The agent's instructions are its card chain; the tools it may use are the warp threads, and a tool that is not threaded cannot be used; every run weaves a strip of cloth, one row per step. Characters get woven name labels, like the tag sewn into a coat.
- **Signature: the woven row.** A row is woven into the run's cloth only when the server confirms that step. A failed step leaves a dropped thread with its reason pinned beside it. A step waiting for your yes stops the shuttle mid-row with the Approve lever lit. Budget is the thread left on the bobbin, unwound only by server-counted tokens.
- **Palette family:** weaving shed: dark oak frame, cast-iron grey, oatmeal wool cloth, undyed cotton warp; cobalt thread is the only action colour.
- **Type:** Bodoni Moda for titles and card-chain names, Karla for controls, Victor Mono for step numbers, tokens and times.
- **Check at pitch:** cobalt sits nearest Engineering's engineer's blue and Calendar's sky blue, and Chat uses blue ink for links. Keep cobalt brighter and a little warmer, and never use it for links. Keep the pattern cards as narrow laced strips so they don't read as The Punch Clock's manila cards or The Cork Wall's index cards.

**B. The Kennel.** Working dogs at a sheepdog trial: each agent is a dog on the field, commands are whistles, and a dog returns to heel only when the server says its run ended. Warm and memorable, but the animal metaphor strains for budgets, approvals and team graphs, and it can read as a toy to people running real work.

**C. The Marionette Bridge.** A puppeteer's control bar where each string is a permission; cutting a string revokes a tool, and a string tightens only while the server runs that tool. Strong on permissions, but puppets suggest deception, which is the wrong note for something that acts in your name, and it fits the Characters room better than the rest.

## 4. First ten minutes and defaults

First open: "What should your first agent do?" with three cards: **Answer questions from my notes** (an assistant), **Watch a topic every week** (a scheduled agent) and **Make a character**. Above them, one line says which model runs agents on this server and what it costs ("Runs on Concord's server model. No charge."). Templates carry only connected tools and the real model.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| New agent | "Untitled agent" until named | assistant (no schedule), off | Agents | instructions field |
| From template | the template's name | its tools, server model | Agents | goal field |
| New schedule | "Every Monday 8:00" in the user's time zone | weekly cron, paused until saved | Schedules | the schedule, next run shown |
| New team | "Team of <first agent>" | one node | Teams | add-worker |
| New character | name typed | private, version 1 | Characters | personality field |

Empty states: Runs says "No runs yet. Press Run, or add a schedule." Schedules says "Nothing runs on its own yet." Characters marketplace says "No published characters yet. Make the first."

Selection rules: the open agent stays open across rooms; a new run opens its trace; a pending approval jumps to the top of the agent with a count in the room tab; nothing scrolls the cloth while you read it.

## 5. Data, in and out, edges

Save: definitions live in the lens artifact store; runs (200 per user), threads (400 messages), schedules and budgets live in `STATE.agentsLens` and are written by the debounced state save. A heavy user's 200 runs of 20 steps with model text is several megabytes inside the process snapshot (inference). Move runs to the cockpit run tables (`lib/cockpit/run-store.js`), which already exist, and keep only an index in state. Old runs and Custom GPTs must still load after the merge.

| In / out path | Round-trip test |
|---|---|
| Agent definition out as JSON, back in | same instructions, tools, knowledge ids, model |
| Chat Custom GPTs in (one-time migration) | each shows in Agents and still in Chat's picker |
| Share link to an assistant | another account opens and uses it; revoke stops it |
| Run trace out as Markdown | every step, model and error present |
| Run result as a DTU | opens in the DTUs lens with the run linked |
| Character publish, chat by another account | turns saved for that account only |

| Job | Edge case | Test or reason |
|---|---|---|
| Run | no model available | step fails in words; run is "failed", never "completed" |
| Run | server restarts mid-run | run shows "interrupted", not "running" forever |
| Schedule | fires while the last run is still going | skipped and noted |
| Schedule | run reaches a write with nobody there | pauses for approval; approval expires after 24 hours |
| Spend | cap reached mid-step | halts before the next step on every path |
| Delete | agent deleted with schedules | its schedules are removed |
| Privacy | second account asks for a first account's run id | "run not found" |
| Characters | same account installs 50 times | counts once |

## Build plan

1. Owner picks the identity and confirms the two moves: expert-mode to Chat, NPC packaging to Concordia.
2. Honesty pass: real model per step, real or labelled cost, drop the four diagnostics, budget checks on every path, refuse with no actor, remove shared chrome from the lens body.
3. One definition store: agent artifacts absorb Chat's Custom GPTs and the persona fields; Chat's picker reads it.
4. Planner path on by default with the confirm gate and approvals in the agent's view.
5. Scheduler for interval and cron, with budget and approval rules and the "Agents can't send, post or spend" line.
6. Character safety: AI label, honest answer when asked, report, one install per account.
7. Rooms: Agents, Runs, Schedules, Teams, Characters. Builder walk, then a role walk as an automation builder and a character author on fresh accounts.

Reuse: the agents runtime and its tests, the cockpit planner, confirm gate, `RunCard` and run store, personas whole, Chat's assistant fields (instructions, starters, knowledge ids), the fork preview, `brain-config.js` and `byo-keys.js` for the model list.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
