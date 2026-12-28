# The shelf: 83 apps

Status: the owner's choice, Dec 17, 2026 · replaces the 164 count in `docs/SUPER_APPS_MERGE_MAP.md` · the app table below is generated from `concord-frontend/lib/shell/shelf.ts`, so change apps there

## How we got here

1. `docs/SUPER_APPS_MERGE_MAP.md` merged 267 lenses into 164 apps.
2. `docs/STANDALONE_APPS_SORT.md` sorted the 127 lenses the map didn't mention. The owner chose the whole sort (about 74 apps).
3. The owner set three tests for every fold, in his words:
   - "Same user intent: Do people open these lenses to accomplish closely related jobs?"
   - "Shared workflow: Do the capabilities naturally belong in one product?"
   - "Preserved depth: Does the merged app retain everything useful from both, with clear navigation?"
   Each of the 51 folds and 4 Concordia moves was tested against the code (table below). 10 failed and stay their own apps. Walks can overrule a code-read result: the Engineering walk failed Telecom (11 now stay their own apps).
4. The owner chose to split Restaurant out of Food and to split Earth into Earth, Carbon and Mine (+3).
5. Four leftovers from the merge map's splits leave the shelf as platform pages or system screens: `privacy`, `audit`, `ops` (platform pages) and `affect` (its engine goes to Mind of Concord, a person's mood check-ins to Mind). `srs` (flashcards) folds into Language as its Study room (the owner's call, Dec 17).

So: 32 apps from the merge map + 3 splits + 21 standalone products + 14 apps that already have an identity + Concordia + Vault + 10 that failed a fold test + `srs` = 83, plus Telecom, which the Engineering walk moved out of Engineering on Dec 17 = 84, minus Flashcards, which the owner folded into Language on Dec 17 = **83 apps**, 8 of which wait on money work and 1 (Vault) the owner skipped.

## The 83 apps

The owner's calls on Dec 17: Pets folds into Home, Flashcards (`srs`) folds into Language, Voice stays its own app.

<!-- shelf:start (generated from concord-frontend/lib/shell/shelf.ts; run node scripts/generate-shelf-doc.mjs) -->

| # | App | Home lens | Category | Older pages inside it | Plan | Walk dossier (tier) |
|---|---|---|---|---|---|---|
| 1 | Healthcare | `healthcare` | Health | `pharmacy`, `veterinary` | `docs/lens-specs/healthcare-product-sheet.md` | healthcare.md (Not ready) |
| 2 | Mind | `mental-health` | Health | `meditation`, `mind`, `wellness` | `docs/lens-specs/mental-health-product-sheet.md` | mind.md (Not ready) |
| 3 | Legal (Chambers) | `legal` | Work | `disputes`, `ethics`, `law`, `tools` | `docs/lens-specs/legal-product-sheet.md` | legal.md (Not ready) |
| 4 | HR (The Punch Clock) | `hr` | Work | `organ`, `strategic-adds` | `docs/lens-specs/hr-product-sheet.md` | hr.md (Not ready) |
| 5 | Writing | `creative-writing` | Create | `literary`, `poetry` | `docs/lens-specs/creative-writing-product-sheet.md` | writing.md (Not ready) |
| 6 | Trades | `trades` | Work | `carpentry`, `construction`, `electrical`, `hvac`, `landscaping`, `masonry`, `plumbing`, `welding` | `docs/lens-specs/trades-product-sheet.md` | trades.md (Not ready) |
| 7 | Projects | `projects` | Work | `consulting`, `services`, `suffering` | `docs/lens-specs/projects-product-sheet.md` | projects.md (Not ready) |
| 8 | Operations | `manufacturing` | Work | `logistics`, `supplychain` | `docs/lens-specs/manufacturing-product-sheet.md` | operations.md (Not ready) |
| 9 | Research | `research` | Learn and explore | `commonsense`, `debate`, `grounding`, `inference`, `paper`, `philosophy`, `reasoning` | `docs/lens-specs/research-product-sheet.md` | research.md (Not ready) |
| 10 | Lab | `lab` | Learn and explore | `bio`, `chem`, `frontier`, `materials`, `math`, `neuro`, `physics`, `quantum`, `science` | `docs/lens-specs/lab-product-sheet.md` | lab.md (Not ready) |
| 11 | Calendar | `calendar` | Everyday | `timeline` | `docs/lens-specs/calendar-product-sheet.md` | calendar.md (Not ready) |
| 12 | Messages | `message` | Talk and meet | `anon`, `mail` | `docs/lens-specs/message-product-sheet.md` | messages.md (Not ready) |
| 13 | Social | `social` | Talk and meet | `answers`, `artistry`, `feed`, `forum`, `thread` | `docs/lens-specs/social-product-sheet.md` | social.md (Not ready) |
| 14 | Home | `household` | Everyday | `diy`, `energy`, `home-improvement`, `maker`, `parenting`, `pets` | `docs/lens-specs/household-product-sheet.md` | home.md (Not ready) |
| 15 | Food | `food` | Everyday | `cooking` | `docs/lens-specs/food-product-sheet.md` | food-walk.md (Not ready) |
| 16 | Earth | `environment` | Learn and explore | `desert`, `forestry`, `geology`, `ocean` | `docs/lens-specs/environment-product-sheet.md` | earth.md (Not ready) |
| 17 | Carbon | `carbon` | Work | none | `docs/lens-specs/carbon-product-sheet.md` | earth.md (Not ready) |
| 18 | Mine | `mining` | Work | none | `docs/lens-specs/mining-product-sheet.md` | earth.md (Not ready) |
| 19 | Sky | `astronomy` | Learn and explore | `space` | `docs/lens-specs/astronomy-product-sheet.md` | sky.md (Not ready) |
| 20 | Engineering | `engineering` | Build and analyse | `robotics` | `docs/lens-specs/engineering-product-sheet.md` | engineering.md (Not ready) |
| 21 | Language | `linguistics` | Learn and explore | `srs`, `translation` | `docs/lens-specs/linguistics-product-sheet.md` | language.md (Not ready) |
| 22 | Council | `council` | Talk and meet | `alliance`, `vote` | `docs/lens-specs/council-product-sheet.md` | council.md (Not ready) |
| 23 | Analytics | `analytics` | Build and analyse | `global`, `hypothesis`, `ml`, `temporal` | `docs/lens-specs/analytics-product-sheet.md` | analytics-walk.md (Not ready) |
| 24 | Restaurant (The Pass) | `restaurant` | Work | none | `docs/lens-specs/restaurant-product-sheet.md` | not yet |
| 25 | Productivity | `productivity` | Everyday | `attention`, `goals` | `docs/lens-specs/productivity-product-sheet.md` | not yet |
| 26 | Docs | `docs` | Work | `collab` | `docs/lens-specs/docs-product-sheet.md` | not yet |
| 27 | Daily | `daily` | Everyday | `cognitive-replay`, `reflection`, `self` | `docs/lens-specs/daily-product-sheet.md` | not yet |
| 28 | Fitness (The Platform) | `fitness` | Health | none | `docs/lens-specs/fitness-product-sheet.md` | not yet |
| 29 | Travel (The Steamer Trunk) | `travel` | Everyday | none | `docs/lens-specs/travel-product-sheet.md` | not yet |
| 30 | Atlas | `atlas` | Everyday | none | `docs/lens-specs/atlas-product-sheet.md` | not yet |
| 31 | Whiteboard | `whiteboard` | Create | none | `docs/lens-specs/whiteboard-product-sheet.md` | not yet |
| 32 | Sports | `sports` | Play | none | `docs/lens-specs/sports-product-sheet.md` | not yet |
| 33 | Fashion | `fashion` | Everyday | none | `docs/lens-specs/fashion-product-sheet.md` | not yet |
| 34 | Agents | `agents` | Talk and meet | `bot-builder`, `personas` | `docs/lens-specs/agents-product-sheet.md` | not yet |
| 35 | Game Design | `game-design` | Create | none | `docs/lens-specs/game-design-product-sheet.md` | not yet |
| 36 | Mind of Concord | `cognition` | Learn and explore | `affect`, `cri`, `dreams`, `genesis`, `metacognition`, `metalearning`, `resonance`, `root`, `understanding` | `docs/lens-specs/cognition-product-sheet.md` | not yet |
| 37 | Chat (The Notebook) | `chat` | Talk and meet | `expert-mode` | identity shipped | not yet |
| 38 | Darkroom | `photos` | Create | `gallery`, `photography` | identity shipped | not yet |
| 39 | Code (Proof) | `code` | Build and analyse | `code-quality`, `dx-platform`, `fork`, `legacy`, `repos` | identity shipped; code-folds.md | not yet |
| 40 | Education (The Reading Room) | `education` | Learn and explore | `classroom`, `mentorship` | identity shipped; education-folds.md | not yet |
| 41 | Graph (The Star Chart) | `graph` | Learn and explore | `entity` | identity shipped; graph-folds.md | not yet |
| 42 | Film Studios (The Production Office) | `film-studios` | Create | `creative` | identity shipped; film-studios-folds.md | not yet |
| 43 | Art (The Atelier) | `art` | Create | `fractal` | identity shipped; art-folds.md | not yet |
| 44 | Events (The Box Office) | `events` | Talk and meet | none | `docs/lens-specs/events-product-sheet.md` | not yet |
| 45 | Voice | `voice` | Talk and meet | none | `docs/lens-specs/voice-product-sheet.md` | not yet |
| 46 | Creator | `creator` | Create | none | `docs/lens-specs/creator-product-sheet.md` | not yet |
| 47 | Marketing | `marketing` | Work | none | `docs/lens-specs/marketing-product-sheet.md` | not yet |
| 48 | Automotive | `automotive` | Everyday | none | `docs/lens-specs/automotive-product-sheet.md` | not yet |
| 49 | App Maker | `app-maker` | Build and analyse | `custom`, `forge` | `docs/lens-specs/app-maker-product-sheet.md` | not yet |
| 50 | Database | `database` | Build and analyse | `schema` | to come; database-folds.md | not yet |
| 51 | Security | `security` | Build and analyse | `sentinel` | to come; security-folds.md | not yet |
| 52 | Government | `government` | Public service | `urban-planning` | to come; government-folds.md | not yet |
| 53 | Nonprofit | `nonprofit` | Work | none | to come | not yet |
| 54 | Agriculture | `agriculture` | Work | none | to come | not yet |
| 55 | Aviation | `aviation` | Public service | none | to come | not yet |
| 56 | Public Safety | `law-enforcement` | Public service | `emergency-services` | to come | not yet |
| 57 | Defense | `defense` | Public service | none | to come | not yet |
| 58 | Eco | `eco` | Everyday | none | to come | not yet |
| 59 | Sim | `sim` | Build and analyse | `worldmodel` | to come | not yet |
| 60 | Experience | `experience` | Build and analyse | none | to come | not yet |
| 61 | History | `history` | Learn and explore | none | to come | not yet |
| 62 | AR | `ar` | Create | none | to come | not yet |
| 63 | Observe | `observe` | Build and analyse | none | to come | not yet |
| 64 | Board (The Cork Wall) | `board` | Create | none | identity shipped | not yet |
| 65 | Music (Liner Notes) | `music` | Create | none | identity shipped | not yet |
| 66 | News (The Situation Room) | `news` | Learn and explore | none | identity shipped | not yet |
| 67 | Podcast (The Transcript Page) | `podcast` | Create | none | identity shipped | not yet |
| 68 | Retail (The Stall) | `retail` | Work | `local-business` | identity shipped | not yet |
| 69 | Studio (The Booth) | `studio` | Create | none | identity shipped | not yet |
| 70 | Animation (The Light Table) | `animation` | Create | none | identity shipped | not yet |
| 71 | DTUs (The Binder) | `dtus` | Learn and explore | none | identity shipped | not yet |
| 72 | ConKay | `conkay` | Build and analyse | none | identity shipped | not yet |
| 73 | Concordia | `world` | Play | `achievements`, `black-market`, `careers`, `civic-bonds`, `codex`, `concord-link-frontier`, `courtship`, `crafting`, `creatures`, `crisis-ops`, `deities`, `detective`, `expedition-journal`, `fishing`, `forecast`, `foundry`, `game`, `garage`, `ghost-tracker`, `goddess`, `housing`, `kingdoms`, `lfg`, `move-builder`, `narrative-walk`, `questmarket`, `quests`, `sandbox`, `society`, `spectate`, `sub-worlds`, `tournaments`, `training-room`, `world-creator` | to come; world-folds.md | not yet |
| 74 | Finance | `finance` | Money | `billing`, `markets`, `staking`, `wallet` | waits on money work | not yet |
| 75 | Accounting | `accounting` | Money | `ledger` | waits on money work | not yet |
| 76 | Insurance | `insurance` | Money | `death-insurance`, `inheritance` | waits on money work | not yet |
| 77 | Real estate | `realestate` | Money | none | waits on money work | not yet |
| 78 | Auction House | `market` | Money | `auction` | waits on money work | not yet |
| 79 | Marketplace | `marketplace` | Money | `sponsorship` | waits on money work | not yet |
| 80 | Crypto | `crypto` | Money | none | waits on money work | not yet |
| 81 | Bounties | `bounties` | Money | none | waits on money work | not yet |
| 82 | Vault | `vault` | Learn and explore | none | skipped by the owner | not yet |
| 83 | Telecom | `telecommunications` | Public service | none | to come (walk findings in `docs/lens-dossiers/engineering.md`) | walked inside Engineering (Not ready) |

**Account and data pages (20), not apps:** `admin`, `all`, `announcements`, `audit`, `byo-keys`, `event-timeline`, `export`, `federation`, `import`, `ingest`, `integrations`, `offline`, `ops`, `plugins`, `privacy`, `saved`, `sessions`, `settings`, `sync`, `transfer`.

**Operator screens (18), not apps:** `bridge`, `command-center`, `debug`, `invariant`, `lattice`, `lock`, `mesh`, `meta`, `model-editor-walk`, `ops-telemetry`, `platform`, `psyops`, `queue`, `repair-telemetry`, `system`, `tick`, `ux-suite`, `world-observatory`.

<!-- shelf:end -->

Plans named `<parent>-folds.md` list every useful capability of each lens that folds into that app and where it lives in the app's navigation. Apps with a product sheet carry the same list in a "Folded lenses" section.

## The three tests, fold by fold

| Lens | Parent | Same intent | Shared workflow | Preserved depth | Result | Reason (one line) |
|---|---|---|---|---|---|---|
| code-quality | code | Pass | Pass | Pass | Fold | A developer scans the same project they edit; scans, gate and issues fit a Quality pane and the Proof Strip, detector suite goes to an operator page |
| dx-platform | code | Pass | Pass | Pass | Fold | Diff review, CI gate, rules and teams act on the code being written; its pasted codebases, chat and search repeat what Code already does on real projects |
| fork | code | Pass | Pass | Pass | Fold | Forks, PRs and releases of the repo you push to belong beside History; lineage records drop and the "forked self" preview goes to Mind of Concord |
| legacy | code | Pass | Pass | Pass | Fold | Modernization scans read the same source; dependency graph, roadmap and ROI fit a Modernize view in the Quality pane, its second codebase store drops |
| observe | code | Fail | Fail | Fail | Stays its own app | Datadog-style logs, traces, uptime and on-call watch live services, and Code runs or hosts none; observer reports go to Concordia |
| repos | code | Pass | Pass | Pass | Fold | A second code host with its own files and branches; issues, PRs, CI, security and insights become a Repo pane on Code's one project store |
| custom | app-maker | Pass | Pass | Pass | Fold | A second Retool-style canvas; bindings, wirings, data rules, publish-to-menu and import or export map onto App Maker's tabs, its canvas store drops |
| forge | app-maker | Pass | Pass | Pass | Fold | Describe-and-refine is another way to start an app; Ask and Code tabs plus History, Preview and Deploy hold it, the old prompt-to-DTU forge goes to Mind of Concord |
| maker | app-maker | Fail | Fail | Fail | Goes to Home | Its page is a bench of makes with a spec of materials and steps, not an app builder; that is Home's DIY build workshop |
| schema | database | Pass | Pass | Pass | Fold | Saved schemas, version diffs, migrations, inference and conformance are database design work and fit Designer, Table Browser and Analysis |
| foundry | game-design | Fail | Fail | Fail | Goes to Concordia | It composes Concord systems into a playable Concordia world and publishes it there, which Game Design's sheet rules out as Concordia's builder |
| ar | animation | Fail | Fail | Fail | Stays its own app | 3D scene authoring with WebXR, behaviors and image targets has no place on The Light Table's 2D drawing desk and X-sheet |
| artistry | art | Fail | Fail | Fail | Goes to Social | A Behance-style portfolio network (feed, follows, DMs, jobs) is Social's share-and-follow job, not painting; its analysis tools repeat Art's |
| fractal | art | Pass | Pass | Pass | Fold | A fractal renderer is a generative image tool whose output becomes a layer; renderer, presets, renders and measurements fit one Fractal panel on the studio wall |
| crisis-ops | government | Fail | Pass | Fail | Goes to Concordia | Its crisis list, Declare and Resolve run Concordia's `world_crises` (types like faction_war and dark_world, default world concordia-hub), so the core board is game data; its real USGS/NWS hazard map, FEMA feed, flood and wildfire playbooks, resources and after-action reports should join the public-safety app below. |
| defense | government | Fail | Fail | Pass | Stays its own app | A military C2 desk (threat board, common operating picture, mission plans, classified comms log, unit readiness) serves commanders, not civic staff; only DoD contract search touches Government's Spending. |
| emergency-services | government | Fail | Fail | Pass | Goes to law-enforcement | 911 dispatch moves units in real time, while Government's desks move cases; law-enforcement already holds a second CAD (`cadCreateCall`/`cadDispatchUnit` beside `incident-create-geo`/`dispatch-unit`), so the two make one public-safety app with one dispatch board, as Mark43 and CentralSquare sell it. |
| law-enforcement | government | Fail | Fail | Pass | Stays its own app | Evidence custody, warrants, bookings, police reports and crime maps are police work no Government job touches; it should stay as the public-safety app and take in emergency-services (lens-status also points it at law, which is legal practice, so that is wrong too). |
| urban-planning | government | Pass | Pass | Pass | Fold | Zoning, parcels, scenarios and public comment are a planning department's work beside Government's permits, inspections and meetings; its projects become permits on the Permit desk. |
| sentinel | security | Pass | Pass | Pass | Fold | Both are threat consoles (triage cases, detection rules, alerts); Sentinel's triage joins the SOC incident queue, Shield becomes a Malware tab in Scanner, and the platform sweep and Foundation Intelligence go to operator pages. |
| tools | legal | Pass | Pass | Pass | Goes to Legal + Research + Code (split) | Judged as the split the sort names: e-sign joins Legal's Contracts, Sign as a third candidate in its "pick one e-sign path" decision, web research goes to Research, compile and GitHub tooling to Code. |
| anon | message | Pass | Pass | Pass | Fold | Aliases, safety numbers and disappearing messages are DM features that rebuild on Messages' one social DM system; the privacy lab and Tor status move to Legal compliance, as the sort says (written into the Legal sheet). |
| answers | social | Pass | Pass | Pass | Fold | Asking and answering in a community is already a Social job; Q&A becomes a Question topic type in Communities with accept, bounties, reputation and the one mod queue; the STSVK Oracle goes to Mind of Concord. |
| suffering | projects | Pass | Pass | Pass | Fold | Pain-point mapping, root cause and intervention tracking is a consultant's discovery phase; it becomes a Discovery tab in Work and each intervention can open an issue; Engine Wellbeing and Bio age go to Mind of Concord. |
| telecommunications | engineering | Fail (walk) | Fail (walk) | Fail (walk) | Stays its own app | The code read passed it; the Dec 17 Engineering walk overrules that: RF planners, NOC staff and WISP owners place towers and track outages and SLAs, not beams or bolts, and Engineering's plan has no room for its 8-tab RF planner. See `docs/lens-dossiers/engineering.md`. |
| eco | environment | Fail | Fail | Fail | Stays its own app | Half of eco is a personal green-habits app (carbon footprint, home solar, climate actions, streak challenges) with no place in Earth's outdoor field book; its Air and Life tabs could move to Earth if Dutch wants a split, and Org ESG to Carbon. |
| global | analytics | Pass | Pass | Pass | Fold | Same explore, chart and correlate job on public World Bank tables; indicators import as tables, the map joins Explore, saved views join Reports |
| sim | analytics | Fail | Fail | Fail | Stays its own app | Builds and runs models of a system (stock-and-flow, agents, queues, Monte Carlo) with no table in; its seven tabs and three builders have no room in Analytics |
| temporal | analytics | Pass | Pass | Pass | Fold | Same forecasting job as Analytics' Forecast room and a stronger engine for it (Holt-Winters, backtest, changepoints); Rhythms tab goes to Mind of Concord |
| worldmodel | analytics | Fail | Fail | Fail | Goes to sim | An entity graph you push growth and shocks through to compare what-ifs; that is sim's scenarios, runs and comparison, not table analysis |
| experience | research | Fail | Fail | Fail | Stays its own app | UX research with participants (usability tests, heatmaps, card sorts, surveys, clip reels, prototypes), not papers and citations; its portfolio tab goes to HR |
| history | research | Fail | Fail | Fail | Stays its own app | Most of its 37 actions build and publish TimelineJS-style timelines (eras, events, media, maps, compare); Research has no timeline to hold them |
| transfer | research | Fail | Fail | Fail | Goes to Import page and Mind of Concord | Analogy tab runs Concord's own pattern-transfer engine (Mind of Concord); ETL and migration tabs are data plumbing for the Import page; nothing is a research job |
| frontier | lab | Fail | Fail | Fail | Goes to several homes, split by engine | Ten unrelated engines, not one job: materials decay, QEC decoder and spiking net to Lab benches, FSI and safety envelope to Engineering, ledger and consensus checkers to operator pages |
| neuro | lab | Pass | Pass | Pass | Fold | Analysing a lab recording is bench science; the EEG workbench becomes a Neuroscience bench whose results attach to the signed notebook |
| science | lab | Pass | Pass | Pass | Fold | Same lab notebook job (entries, protocol runs, samples, reagents, calibration) as Lab; its stats call Analytics instead of a second copy |
| commonsense | graph | Fail | Fail | Fail | Goes to Research | The live page is a journal of obvious checks (question, finding, exception, dispute), not a graph; it fits next to Research's Check a claim |
| entity | graph | Pass | Pass | Pass | Fold | Its knowledge-graph workbench is the Chart room's job with more depth (types, provenance, Wikidata); Registry goes with worldmodel, Minds to Mind of Concord |
| classroom | education | Pass | Pass | Pass | Fold | A teacher running a class (classwork, quizzes, gradebook) sits beside the Reading Room's courses, in Teaching and the carrel |
| mentorship | education | Pass | Pass | Pass | Fold | Learning from a person 1:1; mentors shelve in the Catalogue, sessions and goals in the carrel, mentoring in Teaching |
| attention | productivity | Pass | Pass | Pass | Fold | Its focus timer, day planner and distraction log act on the same tasks; focus blocks go to Calendar, cognitive threads to Mind of Concord, the second Eisenhower matrix drops |
| goals | productivity | Pass | Pass | Pass | Fold | Personal goals, check-ins and forecasts link to tasks in a Goals room and Challenges become habits; agent autonomy goes to Agents, team OKRs sit off the first screen |
| reflection | daily | Pass | Pass | Pass | Fold | A second Day One journal; its richer entry model becomes Daily's one store, the Self-Critique Log goes to Mind of Concord, fake encryption and pasted-data tools drop |
| cognitive-replay | daily | Pass | Pass | Pass | Fold | Its moments are short dated lines the member writes, kept in Today; the chat activity stats describe Concord's work and go to Mind of Concord |
| collab | docs | Pass | Pass | Pass | Fold | Live co-editing, tiers, comments and rooms are the sharing layer pages need (rooms become Spaces); sessions go to Messages, facilitation to Projects |
| energy | household | Pass | Pass | Pass | Fold | A homeowner watching power use and the bill beside upkeep and the expense split; all 9 tabs fit an Energy room, the grid operator calculator goes to Engineering |
| pets | household | Pass | Pass | Pass | Fold | Pets sheet's case weighed: its care log, meds, vet visits and sitter code mirror Home's Baby room, and a Pets room keeps all 60 actions and the public lost-pet card |
| creative | film-studios | Pass | Pass | Pass | Fold | Same StudioBinder and Frame.io job; call sheets, breakdown and calendar merge, boards become a Lookbook, proof links and deliverables join Screening room and Release |
| civic-bonds | finance | Fail | Fail | Fail | Goes to world (Concordia) | Realm bond drives in Concordia's sparks, run by rulers with treasury, legitimacy and a corrupt "raid"; that is the kingdoms game, not a personal money tracker |
| crypto | finance | Fail | Fail | Fail | Stays its own app | Mostly a wallet and exchange (send, swap, orders, staking, approvals) while Finance rules out trading; waits on money work, and its Paillier actions are Concord internals |
| bounties | marketplace | Fail | Fail | Pass | Stays its own app | Posting paid software tasks and judging submissions shares no screens with listings, cart and orders; CC payouts wait on money work, Autofix staking goes to an operator page |
| codex | world | Pass | Pass | Pass | Fold | Concordia's own lore reader; browse, Pillars, tag cross-reference, deep links and bookmarks become the Codex in the world menu |
| crafting | world | Pass | Pass | Pass | Fold | Game crafting (swords, potions, spells) already opened by the Workshop station; every tab plus the unmounted forge, skills and locker get Workshop tabs, selling for CC waits |
| narrative-walk | world | Pass | Pass | Pass | Fold | Walks Concordia's 11 authored cinematics with no server actions; becomes the Story trail in the world menu, played by the world's cinematic director |
| world-creator | world | Pass | Pass | Pass | Fold | Builds sub-worlds that Playtest mints into Concordia; drafts, scene editor, biomes and factions become Make a world, discover joins Explore |

**Lenses that went somewhere other than the sort said:** `maker` to Home's DIY workshop, `foundry`, `crisis-ops` and `civic-bonds` to Concordia, `artistry` to Social, `emergency-services` into Public Safety, `worldmodel` into Sim, `commonsense` into Research, `transfer` to the Import page and Mind of Concord, `tools` split (e-sign to Legal, research to Research, compile to Code), `frontier` split by engine (Lab, Engineering, operator pages). Their capability lists get written into those apps' plans as each plan is written or revised.

## Off the shelf

- **`self`** (quantified-self ledger) folds into Daily as a Tracking room, not Concordia (corrected after review).
- **Concordia** takes in, besides the merge map's list: `codex`, `crafting`, `narrative-walk`, `world-creator`, `foundry`, `crisis-ops`, `civic-bonds`.
- **Platform pages:** admin, all, announcements, byo-keys, export, import, ingest, integrations, offline, plugins, saved, settings, sync, privacy, audit, ops, event-timeline, sessions, federation.
- **Concord system screens** (operator pages, or Mind of Concord): see `docs/STANDALONE_APPS_SORT.md`.

## How builders ship

One PR per lens, with one commit per fix or step (the owner's rule, Dec 17). Each dossier's build order and `docs/LENS_ASSEMBLY_LINE.md` stage 9 say the same.

## Fixes to make in code

- **Safety, from walks:** Mind has no crisis help; Healthcare's interaction checker calls warfarin with aspirin or ibuprofen safe; Sky's mount accepts a target under 1 degree from the Sun; Engineering's bolt, column and wall calcs overstate capacity 2 to 20 times; Council's ballots aren't secret and private items leak to other members through the shared audit; Analytics' hypothesis confirm, reject and delete have no owner check. Each is step 0 or 1 of its app's build plan.

`lib/lenses/lens-status.ts` marks `feed`, `forum` and `thread` as deprecated with `whiteboard` as the merge target, and `LensShell.tsx` draws a banner saying so. This list puts all three in Social. The Social walk saw the wrong banner. `suffering`'s entry also points at `paper`; it folds into Projects.
