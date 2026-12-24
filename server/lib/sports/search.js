// server/lib/sports/search.js: finding a tennis player or golfer by name. Team sports are searched by team.
import { read } from "./espn-client.js";
import { findLeague, listSports } from "./registry.js";
import { shapePerson } from "./events.js";

const FIND = "https://site.api.espn.com/apis/common/v3/search?type=player&mode=prefix&limit=20";

export const playerHit = ({ sport, league }, p) => ({ kind: "player", id: p.id, name: p.name, abbrev: null, logo: p.flag || null, sport: sport.id, league: league.id, leagueName: league.name });

// ESPN files golfers under their home tour; the European one plays the same majors, on the same player ids.
const TOUR = { eur: "pga" };
const plain = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export async function searchPlayers(q) {
  const lists = await Promise.all(["tennis", "golf"].map((sport) => read(`find:${sport}:${q}`, `${FIND}&sport=${sport}&query=${encodeURIComponent(q)}`, 3_600_000, (raw) => {
    if (!Array.isArray(raw?.items)) throw new Error("espn search: no items");
    return { items: raw.items.map((i) => ({ league: i.league, person: shapePerson(i) })) };
  })));
  // ESPN's search can leave out the best-known players for a short word, so the ranked ones come first.
  const hits = new Map();
  const words = q.toLowerCase().split(/\s+/);
  const ranked = await Promise.all(listSports().filter((s) => s.follows === "player").flatMap((sport) => sport.leagues.map(async (league) => {
    const found = { sport, league }, list = await sport.module.readRanking(found).catch(() => ({ rows: [] }));
    return list.rows.filter((r) => { const names = plain(r.name).split(/[\s-]+/); return words.every((w) => names.some((n) => n.startsWith(plain(w)))); }).map((r) => playerHit(found, r));
  })));
  for (const hit of ranked.flat()) hits.set(`${hit.league}:${hit.id}`, hit);
  for (const { league, person } of lists.flatMap((l) => l.items)) {
    const found = findLeague(TOUR[league] || league);
    if (found?.sport.follows === "player" && person.id && !hits.has(`${found.league.id}:${person.id}`)) hits.set(`${found.league.id}:${person.id}`, playerHit(found, person));
  }
  return [...hits.values()];
}
