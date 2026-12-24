> **Written earlier, last changed 2026-12-17.** Kept here because code refers to it. Its counts, plans and hosting details may be out of date. For what is true now, read [`STATUS.md`](STATUS.md).

# Super apps: the merge map

> **Superseded count (Dec 17).** The owner chose a deeper sort. The shelf is now **83 apps**, listed in `docs/SHELF_LIST.md` with the three merge tests. Earth's row is now Earth alone (Carbon and Mine have their own sheets). This file still holds the merge groups, splits and corrections that list builds on.

Status: plan, not a build · written 2026-12-17 · nothing in the code changes because of this file

Concord has **267 lenses** today (folders under `concord-frontend/app/lenses/`, not counting `[parent]`). This page lists every super app, the lenses each one absorbs, the lenses that move into Concordia (the game world), and the count you get at the end.

## The count

| | Lenses |
|---|---|
| Today | 267 |
| Merged into a super app | −76 |
| Moved into Concordia | −27 |
| **Apps left on the shelves** | **164** |

**This is not 177.** On Dec 11 the builders proposed 14 round-1 merges, 13 round-2 groups, some moves into Concordia and a few splits, ending at 177 apps on shelves. That list lives on a page called "Lens Consolidation List", which the Chambers and Punch Clock dossiers cite (`docs/lens-dossiers/chambers/DOSSIER.md`, `docs/lens-dossiers/punch-clock/DOSSIER.md`). That page is not in this repo, on any branch or open PR, or in the owner's mail.

So this map is rebuilt from what the repo does have:

- `concord-frontend/lib/lenses/lens-merge-map.ts` (`SUPER_LENS_MERGE_GROUPS`, 23 groups)
- `docs/LENS_REDESIGN_TRIAGE.md` ("Possible duplicates" and the families)
- `docs/LENS_CONSOLIDATION_PLAYBOOK.md`, `lib/destinations.ts`
- intake reads of the domains and components for each group

**Why it lands 13 lower than 177.** The likeliest reasons: this map merges more aggressively in science (Lab takes six lenses, Research takes five) and in Trades (eight), and it moves 25 game-like lenses into Concordia. The builders' list may have kept some of those as their own apps. When the Consolidation List page is dropped into `docs/`, this file gets reconciled to it line by line and the plans follow that list.

## Readiness tiers

Dutch's scale (Dec 17), also in each walk dossier:

- **Flagship:** polished, independently verified, ready to promote
- **Production:** complete core workflows, second walk passed
- **Developing:** useful, but known limitations remain
- **Not ready:** critical workflow failures or unverified functionality

A first walk can only rate Developing or Not ready, because Production needs a second walk passed. An app with no walk yet is "unrated". The Tier column below comes from each app's walk dossier.

## Super apps

Batch = the order product sheets get written. Sheets done: every app that doesn't wait on money work (`docs/lens-specs/<home>-product-sheet.md`). Batch 1 follows the builders' approved first batch (Legal, HR, Darkroom, Writing, Mind), with Healthcare added. Darkroom's identity already shipped, so it only needs its merge.

| Super app | Home lens | Absorbs | Lenses | Batch | Tier | Notes |
|---|---|---|---|---|---|---|
| Healthcare | `healthcare` | `pharmacy`, `veterinary` | 3 → 1 | 1 | Not ready | organ's anatomy explorer moves here |
| Mind | `mental-health` | `meditation`, `wellness` | 3 → 1 | 1 | Not ready |  |
| Legal (Chambers) | `legal` | `law`, `disputes`, `ethics` | 4 → 1 | 1 | Not ready | privacy's DPO studio and audit's compliance suite move in; those two pages stay as platform pages |
| HR | `hr` | `strategic-adds`, `organ` | 3 → 1 | 1 | Not ready | organ's org designer comes here, its anatomy explorer goes to Healthcare |
| Writing | `creative-writing` | `poetry`, `literary` | 3 → 1 | 1 | Not ready |  |
| Darkroom | `photos` | `photography`, `gallery` | 3 → 1 | done | unrated | identity already shipped |
| Trades | `trades` | `carpentry`, `plumbing`, `electrical`, `hvac`, `welding`, `masonry`, `construction`, `landscaping` | 9 → 1 | 2 | Not ready |  |
| Projects | `projects` | `consulting`, `services` | 3 → 1 | 2 | Not ready |  |
| Operations | `manufacturing` | `supplychain`, `logistics` | 3 → 1 | 2 | Not ready |  |
| Research | `research` | `paper`, `grounding`, `reasoning`, `debate`, `philosophy`, `inference` | 7 → 1 | 2 | Not ready |  |
| Lab | `lab` | `physics`, `chem`, `quantum`, `materials`, `math`, `bio` | 7 → 1 | 2 | Not ready |  |
| Earth | `environment` | `geology`, `ocean`, `forestry`, `desert`, `mining` | 6 → 1 | 3 | Not ready |  |
| Sky | `astronomy` | `space` | 2 → 1 | 3 | unrated |  |
| Engineering | `engineering` | `robotics` | 2 → 1 | 3 | unrated |  |
| Language | `linguistics` | `translation` | 2 → 1 | 3 | unrated |  |
| Council | `council` | `vote`, `alliance`, `federation` | 4 → 1 | 3 | unrated |  |
| Calendar | `calendar` | `event-timeline`, `sessions`, `timeline` | 4 → 1 | 3 | Not ready |  |
| Messages | `message` | `mail` | 2 → 1 | 3 | Not ready |  |
| Social | `social` | `feed`, `forum`, `thread` | 4 → 1 | 3 | Not ready |  |
| Analytics | `analytics` | `ml`, `hypothesis` | 3 → 1 | 3 | unrated |  |
| Home | `household` | `home-improvement`, `diy`, `parenting` | 4 → 1 | 3 | Not ready |  |
| Food | `food` | `cooking` | 2 → 1 | 3 | Not ready |  |
| Agents | `agents` | `personas` | 2 → 1 | 3 | unrated |  |
| Chat | `chat` | `expert-mode` | 2 → 1 | 3 | unrated | found in the Agents intake; Chat's identity (The Notebook) already shipped |
| Game Design | `game-design` | none (`game` moves to Concordia) | 1 → 1 | 3 | unrated |  |
| Mind of Concord | `cognition` | `metacognition`, `metalearning`, `understanding` | 4 → 1 | 4 | unrated |  |
| Finance | `finance` | `markets`, `wallet`, `staking`, `billing` | 5 → 1 | waits on money work | unrated |  |
| Accounting | `accounting` | `ledger` | 2 → 1 | waits on money work | unrated |  |
| Insurance | `insurance` | `death-insurance`, `inheritance` | 3 → 1 | waits on money work | unrated |  |
| Real estate | `realestate` | `housing` | 2 → 1 | waits on money work | unrated |  |
| Auction House | `market` | `auction` | 2 → 1 | waits on money work | unrated |  |
| Marketplace | `marketplace` | `sponsorship` | 2 → 1 | waits on money work | unrated |  |
The home lens keeps its route. Every absorbed lens redirects to a room or tab inside the home, and **no backend domain is deleted** (the playbook's rule): the home's page calls the old domain's actions directly.

## Moves into Concordia (27)

These lenses are game systems or play spaces, not tools for a real-world job. They become places or systems inside Concordia, the world lens, and leave the shelf.

`careers`, `black-market`, `questmarket`, `courtship`, `fishing`, `creatures`, `garage`, `kingdoms`, `sub-worlds`, `quests`, `spectate`, `deities`, `goddess`, `expedition-journal`, `training-room`, `move-builder`, `tournaments`, `lfg`, `achievements`, `detective`, `ghost-tracker`, `concord-link-frontier`, `society`, `sandbox`, `forecast` (Concordia's game weather, found in the Analytics intake), `game` (the player layer: XP, habits, trivia, found in the Game Design intake)

Prediction markets and anything else with real money stay out of Concordia. Those wait on the money work.

## Splits (a lens whose parts go to different homes)

| Lens | Part | Goes to |
|---|---|---|
| `organ` | Org designer (`OrgDesigner`, `OrgAnalysisPanel`, 17 actions) | HR |
| `organ` | Anatomy explorer | Healthcare |
| `organ` | Self-model panel (Concord's own organ registry) | Mind of Concord (`cognition`) |
| `strategic-adds` | Track 5, labor data (BLS) | HR. The other seven tracks link out to their own lenses |
| `privacy` | DPO studio, DSAR requests | Legal, as a Compliance panel. The platform privacy page stays |
| `audit` | Compliance suite | Legal. The platform audit log stays as a platform page; CVE checks fit Security |
| `ops` | Incident response | Security. Admin parts stay as platform pages |
| `affect` | A person's mood check-ins | Mind (proposal; not in the count). The system affect engine stays with Mind of Concord |

## Standalone apps (the other 127 lenses)

`docs/STANDALONE_APPS_SORT.md` sorts every lens this map doesn't mention into products, merges, Concordia moves, platform pages and Concord system screens. **It is a proposal for the owner, not part of the 164.** Taken whole, it ends at **74 apps** (76 with this map's Food and Earth splits), far below the builders' 177. A middle path keeps the 164 and takes only the platform pages and system screens off the shelf (35 lenses), which gives 129.

Product sheets for standalone apps so far: Fitness, Travel, Sports, Pets, Fashion.

Where the sort and a sheet disagree:
- **Pets.** The sort folds Pets into Home, as `lens-status.ts` does. The Pets sheet keeps it its own app, with Home's pet tab importing into it and vet records staying in Healthcare.
- **Sports.** `lens-status.ts:945` folds Sports into Fitness. The Sports sheet keeps a fan app (scores and fixtures) and moves training to Fitness and the league sim to Concordia.

## Walk dossiers

A dossier is the builder's brief for one app, written after a real-user walk on concord-os.org. It sits beside the app's plan.

| App | Plan | Dossier |
|---|---|---|
| Mind | `docs/lens-specs/mental-health-product-sheet.md` | `docs/lens-dossiers/mind.md` |
| Healthcare | `docs/lens-specs/healthcare-product-sheet.md` | `docs/lens-dossiers/healthcare.md` |
| Writing | `docs/lens-specs/creative-writing-product-sheet.md` | `docs/lens-dossiers/writing.md` |
| Legal (Chambers) | `docs/lens-specs/legal-product-sheet.md` | `docs/lens-dossiers/legal.md` |
| HR | `docs/lens-specs/hr-product-sheet.md` | `docs/lens-dossiers/hr.md` |
| Trades | `docs/lens-specs/trades-product-sheet.md` | `docs/lens-dossiers/trades.md` |
| Projects | `docs/lens-specs/projects-product-sheet.md` | `docs/lens-dossiers/projects.md` |
| Operations | `docs/lens-specs/manufacturing-product-sheet.md` | `docs/lens-dossiers/operations.md` |
| Research | `docs/lens-specs/research-product-sheet.md` | `docs/lens-dossiers/research.md` |
| Lab | `docs/lens-specs/lab-product-sheet.md` | `docs/lens-dossiers/lab.md` |
| Calendar | `docs/lens-specs/calendar-product-sheet.md` | `docs/lens-dossiers/calendar.md` |
| Social | `docs/lens-specs/social-product-sheet.md` | `docs/lens-dossiers/social.md` |
| Messages | `docs/lens-specs/message-product-sheet.md` | `docs/lens-dossiers/messages.md` |
| Food | `docs/lens-specs/food-product-sheet.md` | `docs/lens-dossiers/food-walk.md` (the older `food.md` is an earlier audit) |
| Home | `docs/lens-specs/household-product-sheet.md` | `docs/lens-dossiers/home.md` |
| Earth | `docs/lens-specs/environment-product-sheet.md` | `docs/lens-dossiers/earth.md` |

## Corrections found during intake

- **Calendar.** `event-timeline` (a platform event log), `sessions` (the resume-where-you-left-off service) and `timeline` (a Facebook-style feed) are not calendar apps. event-timeline and sessions become platform pages and leave the shelf; timeline's feed goes to Social and its roadmap to Projects. The count is unchanged.
- **Messages.** mail's player mail (in-game mail with Concord Coin escrow) moves to Concordia; mail's Gmail client stays in Messages.
- **Food.** food is part home cooking, part restaurant back of house, part Yelp clone. **The owner chose on Dec 17 to split Restaurant out** as its own app (+1).
- **Home.** The owner added "plan a move" as a Home job on Dec 17. The walk backs one Home app. `lens-status.ts:942–946` keeps home-improvement as its own app absorbing diy, and merges pets into household. The owner picks one plan.

- **Earth.** environment is mostly a company carbon-accounting desk (Watershed, Persefoni), and mining is an operations tool for mine companies; neither fits the outdoor field book that geology, ocean, forestry and desert make. Proposal: split into Earth, Carbon (environment's carbon desk plus forestry's credit records) and Mine. If the owner agrees, the count goes up by 2.
- **Council.** federation leaves the shelf as a platform page. Concord's own AI council goes to Mind of Concord, faction intel to Concordia, alliance DMs to Messages, and the diplomacy calculators to Analytics. The count is unchanged.
- **Sky.** space stays with Sky; its pretend mission-control tabs are dropped or move to Concordia. The count is unchanged.
- **Language.** `srs` (flashcards) could fold into Language; that would take the count down by 1. The owner picks.
- **Engineering.** BOMs and MRP go to Operations, materials and unit conversion to Lab, trade code calculators stay with Trades. The count is unchanged.

- **Analytics.** forecast is Concordia's game weather and moves to Concordia; inference is formal logic and joins Research (7 → 1). Analytics becomes 3 → 1 (analytics, ml, hypothesis). Council's diplomacy calculators come here. The count is unchanged.
- **Agents.** expert-mode is an answer engine like Perplexity and moves to Chat (2 → 1). Agents becomes 2 → 1. The count is unchanged.
- **Game Design.** `game` is a player layer (XP, a habit tracker, trivia), not a design tool, so it moves to Concordia; its habit tracker could go to Mind instead. The count is unchanged.
- **Mind of Concord.** It also takes organ's self-model, the system affect engine and Concord's own AI council. Tools a person uses for their own learning move to Research, Education, `srs` and Analytics. The count is unchanged.

If every proposal is taken (Food +1, Earth +2, Language −1), the count is 166.

## Plans that disagree

- `lens-merge-map.ts:79` and `lens-status.ts` put `metacognition` and `metalearning` under `paper` (Research). This map sends both to Mind of Concord, because they measure Concord's own reasoning, not a researcher's work. This map supersedes the older group; change those two files when the merge is built.
- `self` is a quantified-self ledger (metric logging, trends, goals, mood and sleep), not a game system, so it no longer goes to Concordia. It folds into Daily as a Tracking room; only game-progression panels, if any, go to Concordia. The count is unchanged.

- `lib/lenses/lens-status.ts:902` still says creative-writing merges into `paper` and poetry into creative-writing. This map puts creative-writing, poetry and literary together as Writing, and paper into Research. One of the two should change once the owner picks.
- `lens-merge-map.ts` lists money groups (finance, accounting, insurance, real estate, auction, marketplace). They are in the count above, but their product sheets wait until money work is back on.

## Order of the product sheets

1. **Batch 1:** Legal (Chambers), HR (The Punch Clock), Writing, Mind, Healthcare
2. **Batch 2:** Trades, Projects, Operations, Research, Lab
3. **Batch 3:** Earth, Sky, Engineering, Language, Council, Calendar, Messages, Social, Analytics, Home, Food, Agents, Game Design
4. **Batch 4:** Mind of Concord
5. **Waits on money work:** Finance, Accounting, Insurance, Real estate, Auction House, Marketplace
