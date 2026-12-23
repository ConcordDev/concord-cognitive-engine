// server/lib/sports/registry.js
//
// Every sport the Sports lens knows. Adding one is one entry here plus a module
// that reads its data; the actions in domains/sports.js never name a sport.
//
//   experience  "full"   has its own board and game page
//               "simple" shows scores only until its own pages are built
//   follows     what a fan follows: "team", or "player" in tennis and golf
//   nav         "day"  boards are asked for by date
//               "week" boards are asked for by week; with none, ESPN's current week is shown
//               "event" the season is a list of tournaments, and the board is the current one
//   module      { boardDetail(raw, event, league), eventDetail(raw, event, league) } for two-sided games, or
//               { readBoard, readEvent, readPlayer, readRanking, readSeason? } for a sport with players and tournaments
//
// The screen-side registry (concord-frontend/components/sports/app/sports/
// registry.ts) must list the same ids; a frontend test compares the two.

import * as basketball from "./basketball.js";
import * as baseball from "./baseball.js";
import * as football from "./football.js";
import * as hockey from "./hockey.js";
import * as soccer from "./soccer.js";
import * as tennis from "./tennis.js";
import * as golf from "./golf.js";

const SPORTS = new Map();

export function registerSport(def) {
  if (!def?.id || !Array.isArray(def.leagues) || def.leagues.length === 0) {
    throw new Error("registerSport: id and leagues are required");
  }
  SPORTS.set(def.id, { nav: "day", experience: "simple", follows: "team", module: {}, ...def });
}
export function unregisterSport(id) { SPORTS.delete(id); }
export function listSports() { return [...SPORTS.values()]; }
export function getSport(id) { return SPORTS.get(String(id || "")) || null; }

/** A league code from a request → { sport, league }, or null. Codes are only ever matched, never put in a URL. */
export function findLeague(code) {
  if (typeof code !== "string" || !code) return null;
  const want = code.toLowerCase().trim();
  for (const sport of SPORTS.values()) {
    const league = sport.leagues.find((l) => l.id === want);
    if (league) return { sport, league };
  }
  return null;
}

registerSport({
  id: "football", name: "Football", nav: "week", experience: "full", module: football,
  leagues: [
    { id: "nfl", name: "NFL", path: "football/nfl", periods: 4 },
    { id: "ncaaf", name: "College", path: "football/college-football", query: "groups=80&limit=300", periods: 4 },
  ],
});
registerSport({
  id: "basketball", name: "Basketball", experience: "full", module: basketball,
  leagues: [
    { id: "nba", name: "NBA", path: "basketball/nba", periods: 4 },
    { id: "wnba", name: "WNBA", path: "basketball/wnba", periods: 4 },
    // Without groups=50 ESPN only returns ranked teams' games.
    { id: "ncaab", name: "College", path: "basketball/mens-college-basketball", query: "groups=50&limit=300", periods: 2 },
  ],
});
registerSport({
  id: "baseball", name: "Baseball", experience: "full", module: baseball,
  leagues: [{ id: "mlb", name: "MLB", path: "baseball/mlb" }],
});
registerSport({
  id: "hockey", name: "Hockey", experience: "full", module: hockey,
  leagues: [{ id: "nhl", name: "NHL", path: "hockey/nhl", periods: 3 }],
});
registerSport({
  id: "soccer", name: "Soccer", experience: "full", module: soccer,
  leagues: [
    { id: "eng.1", name: "Premier League", path: "soccer/eng.1" },
    { id: "uefa.champions", name: "Champions League", path: "soccer/uefa.champions" },
    { id: "esp.1", name: "La Liga", path: "soccer/esp.1" },
    { id: "ger.1", name: "Bundesliga", path: "soccer/ger.1" },
    { id: "ita.1", name: "Serie A", path: "soccer/ita.1" },
    { id: "fra.1", name: "Ligue 1", path: "soccer/fra.1" },
    { id: "usa.1", name: "MLS", path: "soccer/usa.1" },
    { id: "usa.nwsl", name: "NWSL", path: "soccer/usa.nwsl" },
  ],
});
registerSport({
  id: "tennis", name: "Tennis", experience: "full", module: tennis, follows: "player",
  leagues: [
    { id: "atp", name: "ATP", path: "tennis/atp" },
    { id: "wta", name: "WTA", path: "tennis/wta" },
  ],
});
registerSport({
  id: "golf", name: "Golf", nav: "event", experience: "full", module: golf, follows: "player",
  leagues: [
    { id: "pga", name: "PGA Tour", path: "golf/pga" },
    { id: "lpga", name: "LPGA Tour", path: "golf/lpga" },
  ],
});
