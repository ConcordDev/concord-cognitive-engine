# Sports — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** follow your teams without hunting for them: today's games and live scores first, then the play by play, the schedule, the table and the news, plus a free Pick'em and bracket with friends where nothing is ever staked.

## 0. Intake

Sports is a standalone app (no row in `docs/SUPER_APPS_MERGE_MAP.md`). Lenses merged in: `sports` only. The code decides the user: almost everything it does is for a **fan following scores** (ESPN, theScore). There is no coach or club tool (no availability, no guardian contacts, no team messages) and no fantasy game (no draft, no rosters, no scoring), despite the labels.

| Domain / surface | Actions | Keep / merge / move / drop |
|---|---|---|
| sports, live fan data: `scoreboard`, `espn-game-summary`, `espn-schedule`, `espn-standings`, `espn-news`, `team-lookup`, `league-table`, `team-roster`, `player-lookup`, `feed` | 10 | **Keep as the core.** ESPN's public site API for US leagues and soccer, TheSportsDB for team, player and soccer table lookups |
| sports, personal store: `team-follow`/`list`, `game-*` (6), `prediction-*` (3), `watchlist-*` (3), `athlete-*` (5), `my-scores`, `sports-dashboard`, `reminder-*` (3), `bracket-*` (4), `standing-set`, `standings-table`, `team-news-add`/`list` | 32 | **Keep, rebuilt on real fixtures.** Today these run on games the user types in by hand. Drop `standing-set`/`standings-table` (hand-typed standings beside ESPN's real ones) and `team-news-add` (hand-typed headlines beside ESPN news) |
| sports, training: `performanceStats`, `trainingPlan`, `injuryRisk`, `teamAnalysis`, `training-delete`, plus `TrainingLog` artifacts and the Workbench tab | 5 | **Move to Fitness.** An athlete's training is Fitness's job (Strava, Garmin); Fitness already has plans, training load and race prediction |
| sports, `win-probability` | 1 | Keep as an Expected feature with a visible "rough estimate, not odds" label and per-sport period lengths, or drop. Owner picks |
| Leagues tab: `LeagueStandings`, `MatchSimulator` over `/api/sports/*`, and `sports_careers` (13 macros) | 7 routes, 13 | **Move to Concordia.** It creates leagues in the `concordia-hub` world (`league-wire.ts`) and plays matches with a random roll. It is a game system; `careers`, which already moves to Concordia, uses the same engine (`components/careers/SportsCareerPanel.tsx`) |
| Generic `useLensData('sports','game')` artifacts (Matches, Record tabs) | 0 | Merge into `game-*` as **My games**, one store |

Total: 48 `sports` actions (`grep -c 'registerLensAction("sports"'`).

**Count:** unchanged at 164. Sports stays one app; its training parts go to Fitness and its league sim goes to Concordia, which moves no lens. **Plans that disagree:** `concord-frontend/lib/lenses/lens-status.ts:945` says sports merges into fitness as a mode ("Game/match tracking is a fitness mode"). This sheet recommends against: a fan watching a game and an athlete training are different people with different jobs. If the owner follows lens-status instead, the count becomes 163.

**Fix before ship:**
- **Shared chrome in the body.** `page.tsx` mounts `NorthStarFrame`, `RealtimeDataPanel`, `DepthBadge`, `LensFeedButton` and `SessionRail` inside the lens. The playbook's first hard rule forbids this.
- **Misleading labels.** A tab called "My ESPN" and badges "espn · live" and "espn fantasy · strava" read as a linked ESPN or Strava account. The subtitle promises "FotMob fixtures"; nothing calls FotMob. The Leagues tab is called "Live league engine" but is a random simulation. "Live fixtures feed" ingests past results. Use plain names and credit sources as "Data: ESPN" in small type.
- **Two stores for a game.** Pick'em, watchlist and `my-scores` read `game-*` in `STATE.sportsLens`; Matches and Record read separate `game` artifacts. A game added in one never appears in the other. Standings come from four places (ESPN, TheSportsDB, hand-typed, the league sim).
- **Pick'em and "my scores" are hand-made.** You can only pick on games you typed in, and a pick is settled by a final score you also type. `my-scores` counts as "live" whatever status you set. Picks must sit on real ESPN events and settle from ESPN's final.
- **Reminders never remind.** `reminder-set` stores a row; nothing in the server reads `sportsLens.reminders` to notify anyone. Either deliver them (notifications or Calendar) or call them "Saved games".
- **Ok on failure.** `espn-schedule` skips every day whose fetch fails and returns ok with 0 fixtures, so an ESPN outage looks like an empty week. `espn-standings` returns ok with 0 groups if ESPN changes its shape. Both must say they failed.
- **No cache on the busiest call.** `scoreboard` uses raw `fetch`, and `LiveScoreboard` polls it every 60 s per open tab. Every other ESPN call uses `cachedFetchJson`. Cache it for 30 to 60 s so one busy night doesn't get the server rate-limited by ESPN.
- **Sources are unofficial or key-limited.** The `site.api.espn.com` endpoints are undocumented and keyless; ESPN can change or close them, so every view needs a "last updated" time and a clear "ESPN isn't answering" state. TheSportsDB runs on the public test key "123"; some endpoints are probably limited on it (inference, especially full squad lists). Say "limited data on the free key" when a list comes back short, and never present it as complete. Error text like "espn unreachable: espn 404" should become a plain sentence.
- **Advisories are hidden.** `trainingPlan` and `injuryRisk` return an advisory basis ("rule-of-thumb load heuristic; not a validated injury-risk model") that no component shows; `win-probability` returns "illustrative" that the panel never shows. Fitness inherits the first two; whoever keeps win probability must show its label.
- **Win probability is basketball-shaped.** It assumes 12-minute periods and a 2.5-point home edge for any sport and prints one decimal place. Shown next to a fixture it would read as odds.
- **League sim integrity (goes with the move to Concordia).** Any signed-in user can add teams to any league with a self-chosen power score up to 100 and schedule or play any match by id; `sports_careers.play_match` still forwards `rollOverride`; `/api/sports/tryout` and the Careers panel trust self-reported `athleticSkill` and `reflexSkill`; `GET /api/sports/league/:id/teams` needs no sign-in. Leagues have no owner column.
- **Workbench leftovers (go with the move to Fitness).** The "Team" button always fails with "use bespoke team page", which doesn't exist. "DM coach" asks for a raw user id and sends age, sleep hours and an injury score. "Publish report" posts publicly to federation in one click.
- **Feed oddities.** `feed` picks its league by day of the month and writes public global DTUs. Let the user choose leagues, or drop the feed in favour of the real scoreboard.

Duplicates: two game stores, four standings sources, two news sources (ESPN and hand-typed), two training logs (here and Fitness), `game-detail` unused, `SportsStatsPanel` re-derives a record the server could compute.

**Betting check:** nothing in the code takes bets, shows odds or links to a sportsbook. ESPN's game summary carries betting fields (inference from ESPN's public JSON, which includes odds and pick-centre blocks); `espn-game-summary` already drops them. Keep it that way with a test. ESPN news may include betting promotions (inference); filter them out.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Fan | ESPN app, theScore | Know how my team did, or is doing | Phone at lunch, game last night | Knows the score without searching | Followed team's game is first on Today with ESPN's score and an "updated" time |
| Fan who can't watch | ESPN Gamecast | Follow a game from work | Game in the third quarter | Knows what just happened | Scoring plays in order, refreshed each minute, box score, recap after the final |
| Fan planning the week | ESPN schedule, team sites | Not miss a game | Sunday night | Game is on their calendar | Two weeks of fixtures; .ics export; a reminder that actually fires |
| Fan checking the table | ESPN standings, FotMob | Where does my team stand | Mid-season | Knows the playoff or relegation picture | Standings groups match ESPN; soccer tables from TheSportsDB where ESPN has none |
| Pick'em player | ESPN Pick'em, Yahoo Pick'em | Pick winners each week for bragging rights | Group chat with three friends | Wins the week, or at least the argument | Picks on real fixtures, locked at start time, settled from ESPN finals, a group table |
| Bracket filler | ESPN Tournament Challenge | Fill a bracket for the office or family | Tournament announced | A champion pick and a ranking | Bracket with byes, advancing, champion; free only |
| Rec player or parent | GameChanger (results only), a notes app | Keep a season's results | Just played | Knows the record and streak | **My games**: private W-D-L, streak, next game |

Real devices: a phone, one-handed, often during the game itself (poor signal in a stadium, glare outdoors); a laptop for brackets.

**Child safety.** No roster of minors exists in Sports today, and this sheet adds none. My games stays private: it stores team names, opponents and places, which for a youth team say where children will be; it never becomes public or shareable with locations. Public player pages from TheSportsDB could include under-18 academy players (inference): show a minor's age band, never a birth date. If a coach or club room is ever built, rosters are visible only to the team, guardian contacts only to coaches, and no youth schedule with a location is public. Fitness's coach workspace already holds Teams and a Recruiting board with high-school athletes' academic info and contacts; that is the Fitness sheet's problem to fix, and is flagged there.

**Overlap with Fitness:** Fitness owns the athlete's own training (plans, load, injury risk, race prep, clubs). Sports owns watching and following. The handoff is the five training actions, `TrainingLog` and the Workbench. My games stays here because it records results, not training.

Won't do: betting of any kind (odds, lines, spreads, props, sportsbook links or ads, tipping); stakes or prizes on Pick'em or brackets, in money or Concord Coin; fantasy leagues with drafts and trades (not built, not now); coach and club management (TeamSnap, Spond) unless the owner decides to build it as its own room under the child-safety rules above; club dues and tickets (payments wait for money work); streaming video.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Follow · pick teams | Follow real teams | Must | search across leagues, up to any number, reorder | ESPN team ids | `team-follow` rebuilt on ESPN team ids (**new** field), `team-lookup` | following a team survives reload and shows its next game |
| Today · my teams | Today: followed teams' games | Must | live, final, next; "updated 7:42 PM" | ESPN scoreboard | `scoreboard` (cached), `my-scores` rebuilt on it | a followed team's game shows ESPN's score within a minute |
| Scores · all | Scoreboard by league and date | Must | league switcher, yesterday and tomorrow, user's time zone | ESPN | `scoreboard` | yesterday shows finals, not "scheduled" |
| Game · detail | Play by play, box score, recap | Must | scoring plays only or all plays | ESPN | `espn-game-summary` | plays in order; output has no odds field |
| Plan · schedule | Schedule for a team or league | Must | 1 to 14 days, filter by team, .ics out | ESPN | `espn-schedule` | ESPN down says so, never "0 fixtures" |
| Plan · remind | Game reminders that fire | Must | 15, 30, 60 min before | none | `reminder-*` plus **new** delivery | reminder arrives 30 min before start |
| Table · standings | Standings | Must | conference, division, league | ESPN; TheSportsDB for soccer leagues | `espn-standings`, `league-table` | group totals match ESPN for one league |
| Read · news | Headlines for my teams and leagues | Must | per league, opens the source | ESPN | `espn-news` | link opens the article; betting promos filtered |
| Look up · team and player | Team page, squad, player page | Expected | badge, stadium, squad by position | TheSportsDB | `team-lookup`, `team-roster`, `player-lookup` | short list says "limited data on the free key" |
| Play · Pick'em | Weekly Pick'em on real fixtures | Must | pick per game, lock at start, group table | ESPN finals | `prediction-*` rebuilt on ESPN event ids, settled by the server | pick after start is refused; final settles it; any stake field refused |
| Play · bracket | Bracket | Expected | seeds, byes, advance, champion | none | `bracket-*` | 6 teams make 8 slots with 2 byes; champion crowned |
| Keep · my games | My games (player or parent) | Expected | result, score, place, notes, record, streak | none | `game-*`, one store | 5 logged games give the right W-D-L and streak |
| Watch · estimate | Win probability | Expected | live game only, label shown | the game's own score | `win-probability` | label visible; soccer uses 45-minute halves |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and every sheet pitched in this PR: not The Departure Board's split-flap tiles, not The Situation Room's map, not The Booth's broadcast room.

**A. The Hand-Turned Scoreboard (recommended).** The old outfield scoreboard at a ballpark or a county cricket ground: painted bottle-green boards, cream enamel number plates with black numerals hanging on hooks, a row of small lamps, a clock face on top, and the operator inside who hangs a new plate when the score changes.
- **Signature: the plate drop.** When the server confirms a new score for a followed game (the cached ESPN poll returns a score that differs from the last one stored), that team's number plate drops onto its hook. When ESPN marks the game final, a FINAL plate hangs across the row. A Pick'em pick gets a small chalk tick only when the server settles it from that final. Nothing moves on a client guess.
- **Palette family:** bottle-green painted wood and steel, cream enamel plates, black numerals, rust rivets, a white clock face; tennis-ball optic yellow (a yellow-green) as the only action colour. Live games show by a lit white lamp, which is a state, not an action.
- **Type:** Graduate for titles and the number plates (varsity block letters), Fira Sans for controls, Fira Mono for clocks, start times and stat lines.
- **Check at pitch:** the nearest neighbour is The Departure Board (a big board of changing characters). Keep ours hand-hung plates that drop, never flaps that flip, and green wood, never charcoal. Optic yellow sits between Proof's lime and The Job Box's safety yellow: choose the hex with all three side by side. The bottle green must stay darker and bluer than The Reading Room's lamp green.

**B. The Pennant Wall.** A fan's bedroom wall: felt pennants, a folded pocket schedule, ticket stubs. Signature: a stub is pasted on the wall when ESPN confirms a final for a game you saved. Warm and personal, but close to The Cork Wall and The Fridge Door, which are also things pinned to a surface.

**C. The Press Box.** A radio commentator's booth with a spotting board and headphones. Signature: the call line types out when a scoring play arrives from ESPN. Lively, but text that follows a live event is The Transcript Page's signature, and the booth itself sits near The Booth and The Situation Room.

## 4. First ten minutes and defaults

First open: "Who do you follow?" with a search box and league chips (NBA, NFL, MLB, NHL, WNBA, college, Premier League and more). Pick one or more teams, then land on **Today**. No sign-up prompt for reading scores; following and Pick'em need an account.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Follow a team | the team's name | ESPN team | Today | that team's next game |
| Start a Pick'em | "Week of <date>" | this week's real fixtures in one league | Pick'em | the first open game |
| New bracket | name typed | single elimination, free | Brackets | seed 1 |
| Log my game | "<team> vs <opponent>" | private, today's date | My games | the score field |

Empty states: Today with no teams says "Follow a team and their games land here." Today with no games says "No games today. Next: <team> on <day>." Scores when ESPN fails says "ESPN isn't answering. Last scores from 7:42 PM." Pick'em with no group says "Picks are for fun. Nothing is ever staked."

Defaults: times in the user's time zone; "today" is the user's day, not the server's; scores visible (a "hide scores" switch is Expected for people catching up on a recording).

## 5. Data, in and out, edges

Save: a fan follows a handful of teams; a Pick'em group makes about 15 picks a week per person. Cache ESPN calls for 30 s (live) to 10 min (standings), as the code already does for most.

| In / out path | Round-trip test |
|---|---|
| Followed teams' schedule out as .ics | games appear in Calendar with correct times after a time-zone change |
| Reminder handed to Calendar or notifications | the alert fires once, at the chosen offset |
| Pick'em group invite link | a friend joins, sees the same fixtures and the group table |
| Bracket out as an image and a share link | opens signed out, read-only |
| My games out as CSV | W-D-L in a spreadsheet matches the app |

| Job | Edge case | Test or reason |
|---|---|---|
| Today | server in UTC, fan in New York at 9 pm | the game shows on the fan's today, not tomorrow's board |
| Scores | postponed, suspended or delayed game | status shown in words, no score invented |
| Scores | doubleheader | two rows, not deduped into one |
| Pick'em | soccer final level after extra time, decided on penalties | settled by ESPN's winner flag, not by equal scores reading as a tie |
| Pick'em | pick sent after start time | refused by the server with the start time |
| Schedule | ESPN down for the whole window | error, not an empty week |
| Team page | free key returns a short squad | "limited data" note |
| Player page | player under 18 | age band only |
| Win probability | soccer or hockey game | that sport's period length, or the feature is hidden |

## Build plan

1. Owner decides Sports stays standalone (against `lens-status.ts:945`) and picks the identity.
2. Hand off: training actions, `TrainingLog` and the Workbench to the Fitness sheet; the Leagues tab, `/api/sports/*` and `sports_careers` to Concordia with the integrity fixes listed above. Redirect old tabs; no domain deleted.
3. One store: follows on ESPN team ids, Pick'em, watchlist and reminders on ESPN event ids, `game-*` only for My games. Drop hand-typed standings and news.
4. Honesty fixes: labels, ok-on-failure in schedule and standings, scoreboard cache, "updated" times, free-key notes, advisory and estimate labels, reminder delivery.
5. Server settles picks and stores last-seen scores so the signature has a real event to fire on; a test that no response carries odds or stakes.
6. Remove shared chrome; rooms: Today, Scores, Game, Schedule and Tables, Pick'em and Brackets, My games.
7. Builder walk on a phone during a busy game night; then a role walk as a fan following two teams in two sports over a weekend and running a Pick'em with three friends.

Reuse: `LiveScoreboard`, `scoreboard-card.ts`, `fixture-result.ts`, the Spectator hub's schedule, standings, roster, player and bracket panels, the server's calendar-day and schedule de-dupe helpers, `cachedFetchJson`, `bracket-advance`'s rebuild logic, and `use-recent-leagues.ts` for Concordia.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
