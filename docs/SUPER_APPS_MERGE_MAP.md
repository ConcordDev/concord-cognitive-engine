# Super apps: the merge map

Status: plan, not a build · written 2026-12-17 · nothing in the code changes because of this file

Concord has **267 lenses** today (folders under `concord-frontend/app/lenses/`, not counting `[parent]`). This page lists every super app, the lenses each one absorbs, the lenses that move into Concordia (the game world), and the count you get at the end.

## The count

| | Lenses |
|---|---|
| Today | 267 |
| Merged into a super app | −78 |
| Moved into Concordia | −25 |
| **Apps left on the shelves** | **164** |

**This is not 177.** On Dec 11 the builders proposed 14 round-1 merges, 13 round-2 groups, some moves into Concordia and a few splits, ending at 177 apps on shelves. That list lives on a page called "Lens Consolidation List", which the Chambers and Punch Clock dossiers cite (`docs/lens-dossiers/chambers/DOSSIER.md`, `docs/lens-dossiers/punch-clock/DOSSIER.md`). That page is not in this repo, on any branch or open PR, or in the owner's mail.

So this map is rebuilt from what the repo does have:

- `concord-frontend/lib/lenses/lens-merge-map.ts` (`SUPER_LENS_MERGE_GROUPS`, 23 groups)
- `docs/LENS_REDESIGN_TRIAGE.md` ("Possible duplicates" and the families)
- `docs/LENS_CONSOLIDATION_PLAYBOOK.md`, `lib/destinations.ts`
- intake reads of the domains and components for each group

**Why it lands 13 lower than 177.** The likeliest reasons: this map merges more aggressively in science (Lab takes six lenses, Research takes five) and in Trades (eight), and it moves 25 game-like lenses into Concordia. The builders' list may have kept some of those as their own apps. When the Consolidation List page is dropped into `docs/`, this file gets reconciled to it line by line and the plans follow that list.

## Super apps

Batch = the order product sheets get written. Sheets done: batches 1 and 2, and Calendar, Messages, Social, Home, Food from batch 3 (`docs/lens-specs/<home>-product-sheet.md`). Batch 1 follows the builders' approved first batch (Legal, HR, Darkroom, Writing, Mind), with Healthcare added. Darkroom's identity already shipped, so it only needs its merge.

| Super app | Home lens | Absorbs | Lenses | Batch | Notes |
|---|---|---|---|---|---|
| Healthcare | `healthcare` | `pharmacy`, `veterinary` | 3 → 1 | 1 | organ's anatomy explorer moves here |
| Mind | `mental-health` | `meditation`, `wellness` | 3 → 1 | 1 |  |
| Legal (Chambers) | `legal` | `law`, `disputes`, `ethics` | 4 → 1 | 1 | privacy's DPO studio and audit's compliance suite move in; those two pages stay as platform pages |
| HR | `hr` | `strategic-adds`, `organ` | 3 → 1 | 1 | organ's org designer comes here, its anatomy explorer goes to Healthcare |
| Writing | `creative-writing` | `poetry`, `literary` | 3 → 1 | 1 |  |
| Darkroom | `photos` | `photography`, `gallery` | 3 → 1 | done | identity already shipped |
| Trades | `trades` | `carpentry`, `plumbing`, `electrical`, `hvac`, `welding`, `masonry`, `construction`, `landscaping` | 9 → 1 | 2 |  |
| Projects | `projects` | `consulting`, `services` | 3 → 1 | 2 |  |
| Operations | `manufacturing` | `supplychain`, `logistics` | 3 → 1 | 2 |  |
| Research | `research` | `paper`, `grounding`, `reasoning`, `debate`, `philosophy` | 6 → 1 | 2 |  |
| Lab | `lab` | `physics`, `chem`, `quantum`, `materials`, `math`, `bio` | 7 → 1 | 2 |  |
| Earth | `environment` | `geology`, `ocean`, `forestry`, `desert`, `mining` | 6 → 1 | 3 |  |
| Sky | `astronomy` | `space` | 2 → 1 | 3 |  |
| Engineering | `engineering` | `robotics` | 2 → 1 | 3 |  |
| Language | `linguistics` | `translation` | 2 → 1 | 3 |  |
| Council | `council` | `vote`, `alliance`, `federation` | 4 → 1 | 3 |  |
| Calendar | `calendar` | `event-timeline`, `sessions`, `timeline` | 4 → 1 | 3 |  |
| Messages | `message` | `mail` | 2 → 1 | 3 |  |
| Social | `social` | `feed`, `forum`, `thread` | 4 → 1 | 3 |  |
| Analytics | `analytics` | `forecast`, `inference`, `ml`, `hypothesis` | 5 → 1 | 3 |  |
| Home | `household` | `home-improvement`, `diy`, `parenting` | 4 → 1 | 3 |  |
| Food | `food` | `cooking` | 2 → 1 | 3 |  |
| Agents | `agents` | `personas`, `expert-mode` | 3 → 1 | 3 |  |
| Game Design | `game-design` | `game` | 2 → 1 | 3 |  |
| Mind of Concord | `cognition` | `metacognition`, `metalearning`, `understanding` | 4 → 1 | 4 |  |
| Finance | `finance` | `markets`, `wallet`, `staking`, `billing` | 5 → 1 | waits on money work |  |
| Accounting | `accounting` | `ledger` | 2 → 1 | waits on money work |  |
| Insurance | `insurance` | `death-insurance`, `inheritance` | 3 → 1 | waits on money work |  |
| Real estate | `realestate` | `housing` | 2 → 1 | waits on money work |  |
| Auction House | `market` | `auction` | 2 → 1 | waits on money work |  |
| Marketplace | `marketplace` | `sponsorship` | 2 → 1 | waits on money work |  |
The home lens keeps its route. Every absorbed lens redirects to a room or tab inside the home, and **no backend domain is deleted** (the playbook's rule): the home's page calls the old domain's actions directly.

## Moves into Concordia (25)

These lenses are game systems or play spaces, not tools for a real-world job. They become places or systems inside Concordia, the world lens, and leave the shelf.

`careers`, `black-market`, `questmarket`, `courtship`, `fishing`, `creatures`, `garage`, `kingdoms`, `sub-worlds`, `quests`, `spectate`, `deities`, `goddess`, `expedition-journal`, `training-room`, `move-builder`, `tournaments`, `lfg`, `achievements`, `detective`, `ghost-tracker`, `concord-link-frontier`, `self`, `society`, `sandbox`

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

## Walk dossiers

A dossier is the builder's brief for one app, written after a real-user walk on concord-os.org. It sits beside the app's plan.

| App | Plan | Dossier |
|---|---|---|
| Mind | `docs/lens-specs/mental-health-product-sheet.md` | `docs/lens-dossiers/mind.md` |

## Corrections found during intake

- **Calendar.** `event-timeline` (a platform event log), `sessions` (the resume-where-you-left-off service) and `timeline` (a Facebook-style feed) are not calendar apps. event-timeline and sessions become platform pages and leave the shelf; timeline's feed goes to Social and its roadmap to Projects. The count is unchanged.
- **Messages.** mail's player mail (in-game mail with Concord Coin escrow) moves to Concordia; mail's Gmail client stays in Messages.
- **Food.** food is part home cooking, part restaurant back of house, part Yelp clone. Proposal: split a Restaurant app out of Food. If the owner agrees, the count becomes 165.
- **Home.** `lens-status.ts:942–946` keeps home-improvement as its own app absorbing diy, and merges pets into household. The owner picks one plan.

## Plans that disagree

- `lib/lenses/lens-status.ts:902` still says creative-writing merges into `paper` and poetry into creative-writing. This map puts creative-writing, poetry and literary together as Writing, and paper into Research. One of the two should change once the owner picks.
- `lens-merge-map.ts` lists money groups (finance, accounting, insurance, real estate, auction, marketplace). They are in the count above, but their product sheets wait until money work is back on.

## Order of the product sheets

1. **Batch 1:** Legal (Chambers), HR (The Punch Clock), Writing, Mind, Healthcare
2. **Batch 2:** Trades, Projects, Operations, Research, Lab
3. **Batch 3:** Earth, Sky, Engineering, Language, Council, Calendar, Messages, Social, Analytics, Home, Food, Agents, Game Design
4. **Batch 4:** Mind of Concord
5. **Waits on money work:** Finance, Accounting, Insurance, Real estate, Auction House, Marketplace
