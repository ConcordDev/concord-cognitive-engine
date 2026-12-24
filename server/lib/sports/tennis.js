// server/lib/sports/tennis.js: tournaments, matches set by set, the world ranking, players.
//
// ESPN answers a day with every tournament on that day, each with all of its
// matches from the first round of qualifying on. At the majors and the big
// joint events both tours' matches come together, so each tour keeps its own.
import { read, SITE } from "./espn-client.js";
import { ESPN_ZONE, eventState, localDay, num, shapePerson, stateOf } from "./events.js";
import { readBio } from "./players.js";

const MIN = 60_000, DAY = 86_400_000;
const OWN = { atp: /^(mens|mixed)-/, wta: /^(womens|mixed)-/ };
const day = (iso) => localDay(Date.parse(iso), ESPN_ZONE);
const compact = (d) => d.replaceAll("-", "");
const ENDINGS = { STATUS_RETIRED: "Retired", STATUS_WALKOVER: "Walkover" };

function shapeSide(c, played) {
  const pair = c.roster?.athletes;
  // A pair's id is its two players' ids joined.
  const ids = String(c.id || "").split("-");
  const players = pair ? pair.map((a, i) => shapePerson(a, ids.length === pair.length ? ids[i] : null)) : [shapePerson(c.athlete, c.id)];
  return {
    name: pair ? c.roster.displayName : players[0].name, short: pair ? c.roster.shortDisplayName || c.roster.displayName : players[0].short,
    players, seed: num(c.curatedRank?.current), winner: c.winner === true,
    sets: played ? (c.linescores || []).map((l) => ({ games: num(l.value), tiebreak: num(l.tiebreak), won: l.winner === true })) : [],
  };
}

function shapeMatch(c, draw) {
  const type = c.status?.type || {}, state = eventState(type);
  const sides = [...(c.competitors || [])].sort((a, b) => (a.order || 0) - (b.order || 0));
  return {
    id: String(c.id), draw, round: c.round?.displayName || null, start: new Date(c.date).toISOString(), timeTbd: c.timeValid === false,
    state, statusText: type.shortDetail || type.description || null, ending: ENDINGS[type.name] || null,
    court: c.venue?.court || null, bestOf: num(c.format?.regulation?.periods),
    sides: sides.map((s) => shapeSide(s, state !== "scheduled")),
  };
}

/** The final first, then back through the draw to qualifying. */
const order = (r) => (/^Qualif/.test(r.displayName) ? -100 + num(r.id) + (/Final/.test(r.displayName) ? 50 : 0) : /Group/.test(r.displayName) ? 0 : num(r.id) || 0);

function shapeTournament(e, sport, league) {
  const draws = [], matches = [], rounds = {}, champions = {};
  for (const g of e.groupings || []) {
    const id = g.grouping?.slug;
    if (!id || !OWN[league.id].test(id) || !g.competitions?.length) continue;
    draws.push({ id, name: g.grouping.displayName || id });
    matches.push(...g.competitions.map((c) => shapeMatch(c, id)));
    const seen = new Map(g.competitions.filter((c) => c.round?.displayName).map((c) => [c.round.displayName, order(c.round)]));
    rounds[id] = [...seen].sort((a, b) => b[1] - a[1]).map(([name]) => name);
    const final = matches.find((m) => m.draw === id && m.round === "Final" && m.state === "final");
    const champion = final?.sides.find((s) => s.winner);
    if (champion) champions[id] = { name: champion.name, players: champion.players };
  }
  matches.sort((a, b) => a.start.localeCompare(b.start));
  return {
    id: String(e.id), kind: "tournament", sport: sport.id, league: league.id, leagueName: league.name, name: e.name,
    start: new Date(e.date).toISOString(), end: new Date(e.endDate || e.date).toISOString(), timeTbd: false,
    state: matches.length ? stateOf(matches) : "scheduled", statusText: null, period: null, clock: null,
    venue: e.venue?.displayName || null, city: null, broadcast: null, note: null, away: null, home: null,
    detail: { major: e.major === true, on: matches.length ? day(matches.at(-1).start) : day(e.date), draws, rounds, champions, matches },
  };
}

function readTour({ sport, league }, date = null) {
  const old = date && Date.now() - Date.parse(`${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}T12:00:00Z`) > 3 * DAY;
  return read(`tour:${league.id}:${date || "now"}`, `${SITE}/${league.path}/scoreboard${date ? `?dates=${date}` : ""}`, old ? 360 * MIN : MIN / 2, (raw) => {
    if (!Array.isArray(raw?.events)) throw new Error("espn tennis: no events list");
    return {
      days: (raw.leagues?.[0]?.calendar || []).filter((d) => typeof d === "string").map((d) => d.slice(0, 10)),
      events: raw.events.map((e) => shapeTournament(e, sport, league)),
    };
  });
}

/** When play starts again: the next day on ESPN's calendar, or next year's first tournament. */
async function nextPlay(where, days, today) {
  const ahead = days.find((d) => d > today);
  if (ahead) return `${ahead}T12:00:00.000Z`;
  const year = await readTour(where, `${Number(today.slice(0, 4)) + 1}0104`).catch(() => null);
  return year?.events.map((e) => e.start).filter((s) => day(s) > today).sort()[0] || null;
}

/** One day's matches at each tournament on. With no date: today, or the nearest day that has any. */
export async function readBoard(where, date = null) {
  const tour = await readTour(where, date), today = localDay(Date.now(), ESPN_ZONE);
  const days = [...new Set(tour.events.flatMap((e) => e.detail.matches.map((m) => day(m.start))))].sort();
  const on = date ? `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}` : days.includes(today) ? today : days.find((d) => d > today) || days.at(-1) || today;
  const events = tour.events.flatMap((e) => {
    // A match still going from the night before stays up.
    const matches = e.detail.matches.filter((m) => day(m.start) === on || (m.state === "live" && on === today));
    const has = new Set(matches.map((m) => m.draw));
    return matches.length ? [{ ...e, state: stateOf(matches), detail: { ...e.detail, on, draws: e.detail.draws.filter((d) => has.has(d.id)), matches } }] : [];
  });
  return { date: on, week: null, events, next: on < today && !date ? await nextPlay(where, tour.days, today) : null, fetchedAt: tour.fetchedAt };
}

/** A whole tournament. ESPN has no page for one, so it's found on a day it was played. */
export async function readEvent(where, eventId, date = null) {
  const tour = await readTour(where, date);
  const event = tour.events.find((e) => e.id === eventId);
  if (!event) throw new Error("espn tennis: that tournament isn't on that day");
  return { event, attendance: null, recap: null, fetchedAt: tour.fetchedAt };
}

const count = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ",");

export function readRanking({ league }) {
  return read(`ranking:${league.id}`, `${SITE}/${league.path}/rankings`, 180 * MIN, (raw) => {
    const table = raw?.rankings?.[0];
    if (!Array.isArray(table?.ranks)) throw new Error("espn tennis: no ranking");
    return {
      name: `${league.name} ranking`, updated: table.update || null, columns: [{ label: "Points", name: "Ranking points" }],
      rows: table.ranks.filter((r) => r.athlete?.id).map((r) => ({
        rank: num(r.current), moved: num(r.previous) ? num(r.previous) - num(r.current) : 0, ...shapePerson(r.athlete),
        photo: /^https:\/\/a\.espncdn\.com\//.test(r.athlete.headshot || "") ? r.athlete.headshot : null, cells: [count(r.points)],
      })),
    };
  });
}

/** Who someone is, for following them. */
export async function readFollow(where, id) {
  const [{ player }, ranking] = await Promise.all([readBio(where, id), readRanking(where).catch(() => null)]);
  return { id: player.id, name: player.name, abbrev: null, logo: player.flag || ranking?.rows.find((r) => r.id === id)?.flag || null };
}

const WEEKS = 8;
/** ESPN keeps no list of a player's matches, so they're gathered from the last eight weeks of tournaments. */
async function readMatches(where, id) {
  const now = await readTour(where), today = localDay(Date.now(), ESPN_ZONE);
  const last = [...now.days].reverse().find((d) => d <= today) || today;
  const back = (n) => compact(new Date(Date.parse(`${last}T12:00:00Z`) - n * 7 * DAY).toISOString().slice(0, 10));
  const tours = await Promise.allSettled(Array.from({ length: WEEKS }, (_, n) => readTour(where, back(n))));
  const good = [now, ...tours.filter((t) => t.status === "fulfilled").map((t) => t.value)];
  const found = new Map();
  for (const e of good.flatMap((t) => t.events)) {
    for (const match of e.detail.matches) {
      if (match.sides.some((s) => s.players.some((p) => p.id === id))) found.set(match.id, { tournament: e.name, tournamentId: e.id, on: day(match.start), start: e.start, match });
    }
  }
  return { short: good.length <= WEEKS, list: [...found.values()].sort((a, b) => b.match.start.localeCompare(a.match.start)).slice(0, 30) };
}

export async function readPlayer(where, id) {
  const { player, fetchedAt } = await readBio(where, id);
  const missing = [];
  const [ranking, matches] = await Promise.all([
    readRanking(where).catch(() => { missing.push("ranking"); return null; }),
    readMatches(where, id).catch(() => { missing.push("recent matches"); return { list: [] }; }),
  ]);
  if (matches.short) missing.push("some recent matches");
  const row = ranking?.rows.find((r) => r.id === id);
  const self = matches.list.flatMap((m) => m.match.sides).flatMap((s) => s.players).find((p) => p.id === id);
  return {
    player: { ...player, country: player.country || row?.country || self?.country || null, flag: player.flag || row?.flag || self?.flag || null, photo: player.photo || row?.photo || null },
    season: row ? { name: ranking.name, stats: [{ label: "RANK", name: "World ranking", value: String(row.rank), rank: null }, { label: "PTS", name: "Points", value: row.cells[0], rank: null }] } : null,
    career: [], recent: null, awards: [], matches: matches.list, tournaments: null, missing, fetchedAt,
  };
}
