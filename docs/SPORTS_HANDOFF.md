# Sports handoff

Owner of Sports from here: [revivesyn](https://github.com/revivesyn). Written 2026-12-23.

Football is the latest sport to get its own pages, and this branch is where to start from. Its tests pass, but it has never been run against a real ESPN reply. Do the "Check first" list before it merges.

## Where each sport stands

| Sport | Scoreboard | Game page | Team and player pages |
|---|---|---|---|
| Basketball | full | full | yes |
| Baseball | full | full | yes |
| Football (this branch) | full, by week | full | yes |
| Hockey | scores only | not built | yes |
| Soccer | scores only | not built | yes |

## Check first: football against real games

The people who wrote this couldn't reach ESPN, so the two NFL test replies are built by hand (each has a `_note` saying so). Every field is optional in the code, so a wrong guess should leave a gap, not a wrong number. Confirm these on real replies:

1. `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard`, during a live game:
   - `competitions[0].situation` has `possession`, `down`, `distance`, `shortDownDistanceText`, `possessionText`, `isRedZone`, `homeTimeouts`, `awayTimeouts` and `lastPlay.text`.
   - `possessionText` reads like `KC 22`, using the same letters as the team's `abbreviation`. The ball is placed from that text. The bare `yardLine` is ignored on purpose, because ESPN doesn't say whose goal line it counts from.
   - `leaders` sits on the competition or on each team. Both are read.
2. The same address: `leagues[0].calendar[].entries[]` has `label`, `value` and `detail`, `season` has `year` and `type`, and `week` has `number` and `teamsOnBye`. The week picker is built from these. Check the college calendar too, bowls and playoffs included.
3. The same address with `?dates=2026&seasontype=2&week=5` returns that week.
4. `.../football/nfl/summary?event=<id>`: `drives.previous`, `drives.current`, `scoringPlays`, `boxscore.teams[].statistics` and `boxscore.players[].statistics[].name`. The names expected are the `TEAM_STATS` and `BOX` lists in `server/lib/sports/football.js`.
5. Halftime, a kickoff, overtime, a first and goal, and a postponed game.

Then replace the two hand-built files in `server/tests/fixtures/sports-espn/` (`nfl-board-week.json`, `nfl-summary-live.json`) with trimmed real replies and take the `_note` out.

Two things to look at on a phone: a college Saturday (a long page), and the drives list in a finished game.

## How the code is laid out

Server, `server/lib/sports/`:
- `registry.js`: every sport and league. Adding a sport is one entry here plus a module.
- `espn-client.js`: the only file that calls ESPN for boards and games. It caches the small shaped result, not ESPN's reply.
- `events.js`: the event shape all sports share, plus helpers (`periodScores`, `compareStats`, `statTable`, `sideFinder`).
- `basketball.js`, `baseball.js`, `football.js`: each exports `boardDetail` and `eventDetail`.
- `teams.js`, `players.js`: team and player pages for every sport.
- The actions are in `server/domains/sports.js`. They never name a sport.

Screen, `concord-frontend/components/sports/app/`:
- `sports/registry.ts` and `sports/leagues.ts`: must list the same sports as the server. A test compares them.
- `sports/<sport>/`: a `Row`, a `Board`, a `Game` and `types.ts`.
- `sports/BoardPage.tsx` and `sports/GamePage.tsx`: the frame around every sport's board and game.
- `shared/`: pieces more than one sport uses (`PeriodLine`, `TeamStats`, `StatTable`).
- `shell/scoreboard.css`: the whole look. Everything is scoped to `.scoreboard`.

## Building hockey or soccer next

Hockey first is the shorter job, because it scores by period like basketball.

1. Save a few real ESPN replies, trimmed, into `server/tests/fixtures/sports-espn/`: before, live, final, overtime or penalties, postponed.
2. Add `server/lib/sports/<sport>.js`, then point to it in `registry.js` with `experience: "full"` and `module`. Set `periods` on each league if it scores by period.
3. Add `sports/<sport>/` on the screen side and one entry in `sports/registry.ts`.
4. Give it the thing fans look for. Hockey: shots, power plays, goalies, goals with assists. Soccer: minute by minute, goals and cards, line-ups, home side first, and a level score that isn't a loss.
5. Update the test in `frame-and-picker.test.tsx` that lists which sports have a game page, and the "own pages aren't built yet" test in `sports-app.test.tsx`, which uses hockey as its example.

After that, `docs/lens-specs/sports-product-sheet.md` lists the older parts under More (Pick'em, reminders, brackets, My games). It was written before the new pages, so check each item against the code.

## Rules that hold

- **No betting.** ESPN sends odds with most replies. Only named fields are copied across, and tests check that no odds get out.
- **Nothing made up.** A number ESPN doesn't send stays blank, not zero. When ESPN doesn't answer, the page says so.
- **League codes are matched, never put in a web address.** The same goes for weeks and dates: they are checked first.
- **Signed-out visitors can read scores, nothing personal.** A new signed-out action needs `guestRead`, a line in `concord-frontend/lib/guest-constants.ts` and one in `docs/audits/GUEST_READ_AUDIT.md`.
- **Don't weaken a test or a checker to get it to pass.**
- The lens owns everything below the top bar and right of the left bar. Don't add shared chrome inside it.

## Running it

```bash
cd server && npm install && node --test tests/sports-*.test.js && npx eslint lib/sports domains/sports.js
cd concord-frontend && npm install && npx vitest run components/sports && npx eslint components/sports && npm run type-check
```

`npm run dev` in each folder runs the site. Any new file under `components/` needs at least 60% of its lines covered, or the PR's coverage check fails.
