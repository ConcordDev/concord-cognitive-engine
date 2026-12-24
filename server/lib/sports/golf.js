// server/lib/sports/golf.js: leaderboards, scorecards, the season's tournaments, players.
import { read, SITE } from "./espn-client.js";
import { eventState, localDay, ESPN_ZONE, num, shapePerson } from "./events.js";
import { columnsOf, readBio } from "./players.js";

const MIN = 60_000;
const WEB = "https://site.api.espn.com/apis/common/v3/sports";
const text = (v) => (v == null || v === "" || /^-+$/.test(v) ? null : String(v));
const iso = (d) => new Date(d).toISOString();

const OUT = { STATUS_CUT: "cut", STATUS_FINISH: "finished" };
function statusOf(s) {
  if (/^(WD|DQ|DNS|MDF)/i.test(s?.displayValue || "")) return "out";
  return OUT[s?.type?.name] || (s?.type?.state === "pre" ? "waiting" : s?.type?.state === "post" ? "finished" : "playing");
}

function shapeEntry(c, winnerId, round) {
  const s = c.status || {}, status = statusOf(s), now = num(s.period) || 0;
  const players = c.athlete ? [shapePerson(c.athlete, c.id)] : (c.roster || []).map((r) => shapePerson(r.athlete, r.playerId));
  const lines = (c.linescores || []).filter((l) => !l.isPlayoff && num(l.value) > 0);
  // Until a round is over its number is only the strokes so far.
  const done = (l) => l.period < now || status !== "playing" || num(s.thru) === 18;
  const live = (c.linescores || []).find((l) => !l.isPlayoff && l.period === round);
  return {
    id: String(c.id), name: c.athlete?.displayName || c.team?.displayName || players.map((p) => p.name).join(" / "), players,
    position: status === "cut" ? null : text(s.position?.displayName), moved: num(c.movement) || 0, status, statusText: text(s.displayValue),
    score: text(c.score?.displayValue), strokes: num(c.score?.value), today: status === "waiting" ? null : text(live?.displayValue),
    thru: status === "playing" ? `${text(s.displayThru) || num(s.thru) || 0}${num(s.startHole) === 10 ? "*" : ""}` : null,
    teeTime: status === "waiting" && s.teeTime ? iso(s.teeTime) : null,
    rounds: lines.filter(done).map((l) => l.value), playoff: (c.linescores || []).some((l) => l.isPlayoff),
    winner: winnerId ? String(c.id) === winnerId : false, prize: text(c.statistics?.find((x) => x.name === "officialAmount")?.displayValue),
  };
}

function shapeLeaderboard(e, sport, league) {
  const comp = Array.isArray(e.competitions?.[0]) ? null : e.competitions?.[0];
  const type = comp?.status?.type || e.status?.type || {};
  // Between rounds, or stopped for weather, nobody is out there.
  const state = eventState(type) === "live" && /complete|suspend|delay/i.test(`${type.name} ${type.detail}`) ? "delayed" : eventState(type);
  const round = num(comp?.status?.period), raw = comp?.competitors || [];
  const over = state === "final";
  const first = raw.filter((c) => c.status?.position?.displayName === "1");
  const winnerId = !over ? null : e.winner?.id ? String(e.winner.id) : first.length === 1 ? String(first[0].id) : null;
  return {
    id: String(e.id), kind: "leaderboard", sport: sport.id, league: league.id, leagueName: league.name, name: e.name,
    start: iso(e.date), end: iso(e.endDate || e.date), timeTbd: false, state, statusText: text(type.detail) || text(type.description), period: round, clock: null,
    venue: (e.courses?.find((c) => c.host) || e.courses?.[0])?.name || null, city: null, broadcast: null, note: null, away: null, home: null,
    detail: {
      major: e.tournament?.major === true, rounds: num(e.tournament?.numberOfRounds) || 4, round, purse: text(e.displayPurse),
      defending: text(e.defendingChampion?.athlete?.displayName),
      // The Ryder, Presidents and Solheim Cups are team matches: ESPN sends sessions, not a field.
      format: !comp && e.competitions?.length ? "match" : raw.length ? "stroke" : "none",
      courses: (e.courses || []).map((c) => ({ id: String(c.id), name: c.name, par: num(c.shotsToPar), yards: num(c.totalYards), holes: (c.holes || []).map((h) => ({ n: h.number, par: h.shotsToPar, yards: h.totalYards })) })),
      field: raw.length, players: [...raw].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)).map((c) => shapeEntry(c, winnerId, round)),
    },
  };
}

function readLeaderboard({ sport, league }, eventId = null) {
  return read(`leaderboard:${league.id}:${eventId || "now"}`, `${SITE}/golf/leaderboard?league=${league.id}${eventId ? `&event=${eventId}` : ""}`, MIN / 2, (raw) => {
    if (!Array.isArray(raw?.events)) throw new Error("espn golf: no events list");
    return { events: raw.events.map((e) => shapeLeaderboard(e, sport, league)) };
  });
}

function readCalendar({ league }, date = null) {
  return read(`calendar:${league.id}:${date || "now"}`, `${SITE}/${league.path}/scoreboard${date ? `?dates=${date}` : ""}`, 360 * MIN, (raw) => {
    const l = raw?.leagues?.[0];
    if (!Array.isArray(l?.calendar)) throw new Error("espn golf: no calendar");
    return { events: l.calendar.filter((c) => c?.id && c.startDate).map((c) => ({ id: String(c.id), name: c.label, start: iso(c.startDate), end: iso(c.endDate || c.startDate) })) };
  });
}

/** This season's tournaments, and next season's once this one is over. */
export async function readSeason(where) {
  const now = Date.now(), today = localDay(now, ESPN_ZONE);
  const { events, fetchedAt } = await readCalendar(where);
  const ahead = (list) => list.find((e) => localDay(Date.parse(e.start), ESPN_ZONE) > today) || null;
  let all = events;
  if (!ahead(events)) {
    const later = await readCalendar(where, `${Number(today.slice(0, 4)) + 1}0601`).catch(() => null);
    const had = new Set(events.map((e) => e.id));
    all = [...events, ...(later?.events || []).filter((e) => !had.has(e.id))];
  }
  return { events: all, next: ahead(all), fetchedAt };
}

export async function readBoard(where) {
  const board = await readLeaderboard(where);
  const live = board.events.some((e) => e.state === "live");
  const season = live ? null : await readSeason(where).catch(() => null);
  return { date: null, week: null, events: board.events, next: season?.next?.start || null, nextName: season?.next?.name || null, fetchedAt: board.fetchedAt };
}

const toPar = (v) => (v === "E" ? 0 : num(v));
/** Hole by hole for the whole field. It's a separate, much larger reply than the leaderboard. */
function readCards({ league }, event) {
  const date = localDay(Date.parse(event.start), ESPN_ZONE).replaceAll("-", "");
  return read(`cards:${league.id}:${event.id}`, `${SITE}/${league.path}/scoreboard?dates=${date}`, event.state === "final" ? 60 * MIN : MIN, (raw) => {
    const e = raw?.events?.find((x) => String(x.id) === event.id);
    if (!e) throw new Error("espn golf: no scorecards");
    const cards = {};
    for (const c of e.competitions?.[0]?.competitors || []) {
      cards[c.id] = (c.linescores || []).filter((r) => r.linescores?.length && r.period <= event.detail.rounds).map((r) => {
        const by = new Map(r.linescores.map((h) => [h.period, h]));
        const at = (get) => Array.from({ length: 18 }, (_, i) => (by.has(i + 1) ? get(by.get(i + 1)) : null));
        return { round: r.period, strokes: at((h) => num(h.value)), toPar: at((h) => toPar(h.scoreType?.displayValue)) };
      });
    }
    return { cards };
  });
}

export async function readEvent(where, eventId) {
  const board = await readLeaderboard(where, eventId);
  const event = board.events.find((e) => e.id === eventId);
  if (!event) throw new Error("espn golf: no such tournament");
  const wanted = event.detail.format === "stroke" && event.state !== "scheduled";
  const missing = [];
  const got = wanted ? await readCards(where, event).catch(() => { missing.push("scorecards"); return null; }) : null;
  return { event, cards: got?.cards || {}, missing, attendance: null, recap: null, fetchedAt: board.fetchedAt };
}

const SHOWN = ["cupPoints", "tournamentsPlayed", "wins", "topTenFinishes", "cutsMade", "scoringAverage", "amount"];
const HEADS = { cupPoints: "Points", tournamentsPlayed: "Events", wins: "Wins", topTenFinishes: "Top 10", cutsMade: "Cuts made", scoringAverage: "Average", amount: "Earnings" };

/** The season's points list. */
export function readRanking({ league }) {
  return read(`ranking:${league.id}`, `${WEB}/${league.path}/statistics/byathlete?limit=100&sort=general.cupPoints:desc`, 180 * MIN, (raw) => {
    const c = raw?.categories?.[0];
    if (!Array.isArray(raw?.athletes) || !c?.names) throw new Error("espn golf: no season list");
    const cols = SHOWN.map((n) => c.names.indexOf(n)).filter((i) => i >= 0);
    return {
      name: `${raw.requestedSeason?.year || raw.currentSeason?.year || ""} points list`.trim(), updated: raw.lastUpdated || null,
      columns: cols.map((i) => ({ label: HEADS[c.names[i]], name: c.displayNames?.[i] || HEADS[c.names[i]] })),
      rows: raw.athletes.filter((a) => a.athlete?.id).map((a, i) => ({
        rank: i + 1, moved: 0, ...shapePerson(a.athlete), photo: null, cells: cols.map((x) => text((a.categories?.[0]?.totals || [])[x]) || ""),
      })),
    };
  });
}

export async function readFollow(where, id) {
  const { player } = await readBio(where, id);
  return { id: player.id, name: player.name, abbrev: null, logo: player.flag };
}

function readOverview({ league }, id) {
  return read(`recent:${league.id}:${id}`, `${WEB}/${league.path}/athletes/${id}/overview`, 10 * MIN, (raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.code) throw new Error("espn overview: no page");
    const s = raw.statistics;
    return {
      // With no value behind it, the "0" ESPN shows (sand saves, for everyone) is only a stand-in.
      ranks: raw.seasonRankings?.categories?.length ? raw.seasonRankings.categories.filter((c) => c.value != null && c.displayValue != null).map((c) => ({ label: c.abbreviation, name: c.displayName, value: String(c.displayValue), rank: text(c.rankDisplayValue) })) : [],
      career: s?.labels && s.splits?.length ? [{ id: "competitions", name: s.displayName || "This season", columns: columnsOf(s), rows: s.splits.map((x) => ({ season: x.displayName || "", team: null, cells: x.stats || [] })), total: null }] : [],
      tournaments: (raw.recentTournaments || []).flatMap((t) => t.eventsStats || []).flatMap((e) => {
        const c = e.competitions?.[0]?.competitors?.[0];
        return c ? [{
          id: String(e.id), name: e.name, start: iso(e.date), position: statusOf(c.status) === "cut" ? null : text(c.status?.position?.displayName), status: statusOf(c.status),
          score: text(c.score?.displayValue), rounds: (c.linescores?.items || c.linescores || []).map((l) => num(l.value)).filter((v) => v > 0),
        }] : [];
      }).sort((a, b) => (Date.parse(b.start) || 0) - (Date.parse(a.start) || 0)),
    };
  });
}

export async function readPlayer(where, id) {
  const { player, season, fetchedAt } = await readBio(where, id);
  const missing = [];
  const more = await readOverview(where, id).catch(() => { missing.push("recent tournaments"); return null; });
  // The short summary first, then what the ranking adds to it.
  const stats = [...(season?.stats || []), ...(more?.ranks || [])].filter((s, i, all) => s.rank && all.findIndex((x) => x.name === s.name) === i);
  return {
    player, season: stats.length ? { name: season?.name || null, stats: stats.slice(0, 8) } : season,
    career: more?.career || [], recent: null, awards: [], matches: null, tournaments: more?.tournaments || [], missing, fetchedAt,
  };
}
