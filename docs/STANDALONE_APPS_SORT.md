# Standalone lenses: where each one goes

Proposal, not a build. Written 2026-12-17 from a read-only look at the repo (page.tsx, server/domains action counts, docs/lens-specs, lens-status.ts, manifest.ts). Covers the 127 lens folders in the list of 130 entries that `docs/SUPER_APPS_MERGE_MAP.md` does not mention (error.tsx, layout.tsx and loading.tsx are files, not lenses).

Actions = unique action names registered for the lens domain in `server/domains/` and `server.js` (crisis-ops counts `crisis`, codex counts `lore`, world-observatory counts `worldstate`, civic-bonds counts `civic_bonds`).

| Lens | Actions | Class | Goes to or job | Reference | Note |
|---|---|---|---|---|---|
| `productivity` | 50 | Product | Personal task manager: tasks, projects, reminders, habits | Todoist | Absorbs goals and attention |
| `docs` | 44 | Product | Team wiki and documents | Notion | Absorbs collab. lens-status still says deprecated into whiteboard |
| `daily` | 38 | Product | Daily journal: mood, habits, entries | Day One | Absorbs reflection and cognitive-replay. lens-status says deprecated into whiteboard |
| `fitness` | 78 | Product | Training log and coaching programs | Strava | lens-status merges sports here; this table keeps sports separate |
| `travel` | 62 | Product | Trip itineraries and bookings in one place | TripIt | Old fake trip store removed in rebuild |
| `whiteboard` | 71 | Product | Visual canvas for planning and workshops | Miro | lens-status points several lenses here; board keeps its own identity |
| `atlas` | 59 | Product | Maps, places, routes | Google Maps | Terrain, signals and tomography tabs look like Concord internals; trim to map and trips |
| `events` | 48 | Product | Run events: ticketing, RSVP, check-in | Eventbrite |  |
| `sports` | 48 | Product | Follow teams: scores, standings, fixtures | ESPN | Real scoreboard and TheSportsDB feeds |
| `fashion` | 69 | Product | Wardrobe catalog and outfit planning | Stylebook | lens-status target "lifestyle" does not exist |
| `voice` | 47 | Product | Record and transcribe meetings and notes | Otter.ai | lens-status says mode of studio |
| `creator` | 43 | Product | Run a creator business: audience, posts, memberships | YouTube Studio / Patreon | Membership payouts wait on money work |
| `marketing` | 67 | Product | Campaigns, email, leads for a business | HubSpot Marketing Hub | Manifest dataTier SIM_GRADE_A (LLM-generated data) |
| `automotive` | 60 | Product | Car upkeep: service log, fuel, costs | Drivvo / CARFAX Car Care | lens-status says merge into trades; car owners are not tradespeople |
| `app-maker` | 54 | Product | Build no-code apps | Bubble | Absorbs forge, custom, maker |
| `database` | 48 | Product | Query and edit databases | DBeaver / TablePlus | Absorbs schema |
| `security` | 39 | Product | Security operations: alerts, vulns, incidents | Splunk / CrowdStrike | Absorbs sentinel; map already sends ops incident response here |
| `nonprofit` | 50 | Product | Donor CRM and fundraising | Bloomerang | Donations wait on money work |
| `government` | 82 | Product | Public-agency workbench: permits, services, records | Accela | Absorbs urban-planning, law-enforcement, emergency-services, crisis-ops, defense |
| `agriculture` | 71 | Product | Farm field records and precision ag | Climate FieldView |  |
| `aviation` | 55 | Product | Flight planning for pilots | ForeFlight |  |
| `global` | 19 | Merge | Analytics |  | World Bank indicators explorer; cross-domain search belongs to platform search |
| `sim` | 23 | Merge | Analytics |  | AnyLogic-style modeling console. Manifest SIM_GRADE_A |
| `temporal` | 18 | Merge | Analytics |  | Time-series forecasting |
| `worldmodel` | 49 | Merge | Analytics |  | Digital-twin counterfactual sims (Palantir Foundry); overlaps entity |
| `ar` | 20 | Merge | Animation |  | AR scene authoring (Adobe Aero) with 3D/animation |
| `custom` | 23 | Merge | App Maker |  | Retool-style canvas builder; same job |
| `forge` | 25 | Merge | App Maker |  | v0-style app generator; same job |
| `maker` | 6 | Merge | App Maker |  | Thin: a make is a name plus free-text spec, 6 actions. Manifest SIM_GRADE_A |
| `artistry` | 43 | Merge | Art |  | Portfolio (Behance) for the art app |
| `fractal` | 15 | Merge | Art |  | Fractal renderer as a generative-art tool |
| `code-quality` | 12 | Merge | Code |  | Static analysis panel |
| `dx-platform` | 25 | Merge | Code |  | Copilot-style dev platform features |
| `fork` | 20 | Merge | Code |  | Fork network; its lattice "forked self" preview goes to Mind of Concord. Manifest SIM_GRADE_A |
| `legacy` | 16 | Merge | Code |  | Legacy-modernization scans |
| `observe` | 29 | Merge | Code |  | Datadog-style monitoring (ObservePlatform) for apps you build; its observer-report tab (world ripple state, paid in CC) goes to Concordia |
| `repos` | 43 | Merge | Code |  | GitHub-style repos belong with the IDE |
| `cognitive-replay` | 15 | Merge | Daily |  | Renamed to a moment journal; same job as Daily |
| `reflection` | 50 | Merge | Daily |  | Second Day One journal; self-critique log tab is Concord-side |
| `schema` | 18 | Merge | Database |  | Schema modeling is part of a DB client |
| `collab` | 60 | Merge | Docs |  | Rooms, shared docs, sessions are the collaboration layer of a wiki |
| `eco` | 29 | Merge | Earth |  | Weather and air quality, species ID, carbon footprint; its corporate ESG tab fits Carbon if the Earth split happens |
| `classroom` | 34 | Merge | Education |  | Teacher side (Google Classroom) of the learning app |
| `mentorship` | 31 | Merge | Education |  | 1:1 mentoring is a learning path; lens-status agrees |
| `telecommunications` | 23 | Merge | Engineering |  | RF/network planning; lens-status agrees |
| `creative` | 78 | Merge | Film Studios |  | StudioBinder production management, same as film-studios; old fake CRUD removed |
| `civic-bonds` | 16 | Merge | Finance |  | Micro-bond engine; feature flag off, page shows a coming-soon note. Waits on money work |
| `crypto` | 71 | Merge | Finance |  | Coinbase-style; real money, waits on money work. lens-status calls it system |
| `foundry` | 39 | Merge | Game Design |  | No-code game builder (Roblox Studio) |
| `crisis-ops` | 18 | Merge | Government |  | Emergency management (Everbridge); crises carry origin_world_id, check it is not Concordia data |
| `defense` | 35 | Merge | Government |  | Force-structure/C2 desk; thin page over a workspace |
| `emergency-services` | 38 | Merge | Government |  | CAD dispatch board; thin page over a workspace |
| `law-enforcement` | 35 | Merge | Government |  | Police records and dispatch (Mark43); lens-status says law, but this is agency work not legal practice |
| `urban-planning` | 32 | Merge | Government |  | Zoning, parcels, scenarios for city planners |
| `commonsense` | 29 | Merge | Graph |  | Stripped to a one-panel capture journal; ConceptNet desk unmounted, most actions unsurfaced |
| `entity` | 21 | Merge | Graph |  | Knowledge-graph and Wikidata workbench; Minds tab goes to Mind of Concord |
| `energy` | 35 | Merge | Home |  | Home energy monitor (Sense); lens-status says engineering |
| `pets` | 62 | Merge | Home |  | Map correction already notes lens-status merges pets into household |
| `frontier` | 2 | Merge | Lab |  | STUB: 7 of 10 engines render "not built yet"; 2 actions |
| `neuro` | 16 | Merge | Lab |  | EEG analysis; bench mode is disclosed synthetic signal |
| `science` | 35 | Merge | Lab |  | Lab notebook and stats (LabArchives/Prism). Manifest SIM_GRADE_A |
| `tools` | 15 | Merge | Legal |  | Grab bag: e-signature goes to Legal, web research to Research, compile to Code. Manifest SIM_GRADE_A |
| `bounties` | 13 | Merge | Marketplace |  | Bounty board pays out in CC; waits on money work |
| `anon` | 21 | Merge | Messages |  | Pseudonymous messenger; privacy lab (hardcoded, disclosed example dataset) fits Legal compliance |
| `attention` | 31 | Merge | Productivity |  | Focus timer and day planner (Sunsama); threads/cognition tab goes to Mind of Concord |
| `goals` | 24 | Merge | Productivity |  | Personal goals and OKRs sit beside tasks; its agent-autonomy tab goes to Agents |
| `suffering` | 23 | Merge | Projects |  | Feedback and pain-point board (Productboard); Engine Wellbeing tab is operator-only; "Bio age" synthetic clock |
| `experience` | 54 | Merge | Research |  | UX research (Maze); its career portfolio tab fits HR |
| `history` | 48 | Merge | Research |  | Historical research with sources |
| `transfer` | 24 | Merge | Research |  | Analogy finder; its ETL and migration tabs belong on the Import platform page |
| `sentinel` | 26 | Merge | Security |  | Second CrowdStrike-style threat console over shield/intel macros |
| `answers` | 33 | Merge | Social |  | Community Q&A is a forum; Oracle tab is STSVK. Writes a "view-event" artifact only so the wiring scanner counts the page |
| `codex` | 4 | Concordia | Lore library |  | Canon reader; 4 actions |
| `crafting` | 21 | Concordia | Crafting system |  | MMO crafting bench |
| `narrative-walk` | 0 | Concordia | Story trail |  | Client-only cinematics, no server actions. Manifest SIM_GRADE_A |
| `world` | 57 | Concordia | Concordia home (stays on the shelf as Concordia) |  | The world lens every Concordia move lands in |
| `world-creator` | 25 | Concordia | Sub-world builder |  | Map already moves sub-worlds to Concordia |
| `admin` | 23 | Platform page | Admin console |  |  |
| `all` | 10 | Platform page | Lens launcher / hub |  |  |
| `announcements` | 3 | Platform page | Operator announcements and roadmap |  | 3 actions |
| `byo-keys` | 0 | Platform page | Bring-your-own API keys |  | REST only, no lens actions |
| `export` | 28 | Platform page | Export |  |  |
| `import` | 27 | Platform page | Import |  | Takes transfer ETL tabs |
| `ingest` | 42 | Platform page | Document and data intake |  | Lattice-seed tab is operator-side |
| `integrations` | 30 | Platform page | Connected apps (Zapier-style) |  |  |
| `offline` | 13 | Platform page | Offline mode |  |  |
| `plugins` | 0 | Platform page | Plugin gallery |  | REST only, no lens actions |
| `saved` | 11 | Platform page | Saved items and collections |  |  |
| `settings` | 3 | Platform page | Settings |  |  |
| `sync` | 18 | Platform page | Cross-device sync |  |  |
| `cri` | 22 | System screen | Mind of Concord |  | CRETI quality scores for DTUs |
| `dreams` | 12 | System screen | Mind of Concord |  | Dream engine records; members only add tags |
| `genesis` | 9 | System screen | Mind of Concord |  | Emergent AI agents; writes a "view-event" artifact only so the wiring scanner counts the page |
| `resonance` | 16 | System screen | Mind of Concord |  |  |
| `root` | 11 | System screen | Mind of Concord |  | Glyph (refusal) algebra calculator from STSVK |
| `bridge` | 24 | System screen | Operator/admin |  | Cross-world federation console |
| `command-center` | 40 | System screen | Operator/admin |  | Stripped to "one alert" panel; old cockpit unmounted, 40 actions mostly unsurfaced |
| `debug` | 37 | System screen | Operator/admin |  |  |
| `invariant` | 19 | System screen | Operator/admin |  |  |
| `lattice` | 6 | System screen | Operator/admin |  | Brain training corpus desk |
| `lock` | 13 | System screen | Operator/admin |  |  |
| `mesh` | 35 | System screen | Operator/admin |  | DTU transport mesh; its chat tab could go to Messages |
| `meta` | 18 | System screen | Operator/admin |  | Codebase inventory |
| `ops-telemetry` | 0 | System screen | Operator/admin |  | Admin-gated REST, no lens actions |
| `platform` | 23 | System screen | Operator/admin |  | Concord-wide dashboard: autogen pipeline, nerve center, scopes |
| `psyops` | 17 | System screen | Operator/admin |  | NPC skill-divergence and threat console |
| `queue` | 18 | System screen | Operator/admin |  |  |
| `repair-telemetry` | 0 | System screen | Operator/admin |  | REST only, no lens actions |
| `system` | 26 | System screen | Operator/admin |  |  |
| `tick` | 12 | System screen | Operator/admin |  |  |
| `ux-suite` | 11 | System screen | Operator/admin |  | Component directory; fabricated demo data removed |
| `world-observatory` | 3 | System screen | Operator/admin |  | Concordia population/faction board; 3 read-only actions |
| `animation` | 58 | Already has an identity | Keeps its own identity |  |  |
| `art` | 74 | Already has an identity | Keeps its own identity |  |  |
| `board` | 56 | Already has an identity | Keeps its own identity |  |  |
| `code` | 98 | Already has an identity | Keeps its own identity |  |  |
| `conkay` | 6 | Already has an identity | Keeps its own identity |  |  |
| `dtus` | 33 | Already has an identity | Keeps its own identity |  |  |
| `education` | 97 | Already has an identity | Keeps its own identity |  |  |
| `film-studios` | 102 | Already has an identity | Keeps its own identity |  |  |
| `graph` | 50 | Already has an identity | Keeps its own identity |  |  |
| `music` | 102 | Already has an identity | Keeps its own identity |  |  |
| `news` | 43 | Already has an identity | Keeps its own identity |  |  |
| `podcast` | 61 | Already has an identity | Keeps its own identity |  |  |
| `retail` | 125 | Already has an identity | Keeps its own identity |  |  |
| `studio` | 82 | Already has an identity | Keeps its own identity |  |  |
| `vault` | 15 | Skipped | Skipped by owner |  |  |

## Counts

- Products: 21
- Merges: 51
- Concordia: 5 (4 move in and leave the shelf; `world` is Concordia itself and stays)
- Platform pages: 13
- Concord system screens: 22 (5 fit Mind of Concord, 17 are operator/admin pages)
- Already has an identity: 14
- Skipped: 1 (vault)

**Shelf count.** The merge map ends at 164, counting all of these as shelf apps. Taking every row here removes 51 merges, 4 Concordia moves, 13 platform pages and 22 system screens (90 in all), so **164 becomes 74**. If the map's three proposals are also taken (+2 net), 76.

Stays on the shelf from this list: 21 Products, 14 identity apps, `world` and `vault` (37).

## Order of the product sheets

Most-used consumer tools first, then pro tools.

1. **Batch 1:** Todoist → `productivity`, Notion → `docs`, Day One → `daily`, Strava → `fitness`, TripIt → `travel`
2. **Batch 2:** Miro → `whiteboard`, Google Maps → `atlas`, Eventbrite → `events`, ESPN → `sports`, Stylebook → `fashion`
3. **Batch 3:** Otter.ai → `voice`, YouTube Studio → `creator`, HubSpot Marketing Hub → `marketing`, Drivvo → `automotive`, Bubble → `app-maker`
4. **Batch 4:** DBeaver → `database`, Splunk → `security`, Bloomerang → `nonprofit`, Accela → `government`, Climate FieldView → `agriculture`
5. **Batch 5:** ForeFlight → `aviation`

## Flags (stub, demo or fake)

- `frontier`: 7 of 10 engines render "not built yet"; 2 actions.
- `civic-bonds`: behind a feature flag that is off, so the page shows a coming-soon note.
- `commonsense`, `command-center`: stripped to one panel; most of their actions are no longer on the page.
- `maker`: thin (name plus free-text spec, 6 actions).
- `answers`, `genesis`: write a "view-event" artifact on load only so the wiring scanner counts the page as wired.
- `anon` privacy lab runs on a hardcoded example dataset; `neuro` bench mode is synthetic signal; `suffering` shows a synthetic "bio age" clock. All three disclose it on screen.
- Manifest dataTier SIM_GRADE_A (LLM-generated, not real data): `marketing`, `science`, `sim`, `tools`, `fork`, `maker`, `narrative-walk`.
- `observe`: two unrelated halves on one page, Datadog-style monitoring and Concordia observer reports.
- `atlas`: map and trips are real; the terrain, signals and tomography tabs read as Concord internals inside a maps app.
- No lens actions at all (REST or client only, not a stub by itself): `byo-keys`, `plugins`, `ops-telemetry`, `repair-telemetry`, `narrative-walk`.

## Where this disagrees with lens-status.ts

- `docs`, `daily`, `news` are marked deprecated into whiteboard; here docs and daily are Products and news keeps its identity.
- `law-enforcement` → law there, Government here. `automotive` → trades there, Product here. `energy` → engineering there, Home here. `voice` → studio there, Product here. `sports` → fitness there, Product here.
