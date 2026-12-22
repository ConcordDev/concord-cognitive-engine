// server/lib/sports/teams.js
//
// Everything a team's own page shows, from ESPN's public pages for that team.
// Five reads make one page; if any but the first fails the page still opens and
// `missing` names what ESPN didn't answer. Nothing is filled in: a number ESPN
// doesn't send stays null.

import { read, SITE } from "./espn-client.js";
import { num, shapeEvent } from "./events.js";

const STANDINGS = "https://site.api.espn.com/apis/v2/sports";
const MIN = 60_000, HOUR = 60 * MIN;
const hex = (v) => (/^[0-9a-f]{6}$/i.test(v || "") ? v.toLowerCase() : null);
const text = (v) => (v == null || v === "" ? null : String(v).trim() || null);
const logoOf = (t) => t?.logo || t?.logos?.[0]?.href || null;

function readProfile({ sport, league }, id) {
  return read(`team:${league.id}:${id}`, `${SITE}/${league.path}/teams/${id}`, 10 * MIN, (raw) => {
    const t = raw?.team;
    if (!t?.id) throw new Error("espn team: no team");
    // Clubs that go by one name come through with it in both fields.
    const place = text(t.location), nick = text(t.name);
    const venue = t.franchise?.venue;
    const photos = (venue?.images || []).map((i) => i.href).filter((h) => /^https:\/\/a\.espncdn\.com\//.test(h || ""));
    const record = (type) => text(t.record?.items?.find((r) => r.type === type)?.summary);
    return {
      team: {
        id: String(t.id), sport: sport.id, league: league.id, leagueName: league.name,
        name: t.displayName, place: place && nick && place !== nick && t.displayName.startsWith(place) ? place : null,
        nick: place && nick && place !== nick ? nick : t.displayName,
        abbrev: text(t.abbreviation), color: hex(t.color), alt: hex(t.alternateColor), logo: logoOf(t),
        standing: text(t.standingSummary),
        record: { total: record("total"), home: record("home"), road: record("road") },
        venue: venue?.fullName ? {
          name: venue.fullName, city: [venue.address?.city, venue.address?.state].filter(Boolean).join(", ") || null,
          photo: photos.find((h) => /\/interior\//.test(h)) || photos[0] || null,
        } : null,
        group: text(t.groups?.id),
      },
    };
  });
}

function shapeGame(e, sport, league, id) {
  const g = shapeEvent({ ...e, status: e.competitions?.[0]?.status }, sport, league);
  const home = g.home.id === id;
  const us = home ? g.home : g.away, them = home ? g.away : g.home;
  return {
    id: g.id, start: g.start, timeTbd: g.timeTbd, state: g.state, statusText: g.statusText,
    at: e.competitions?.[0]?.neutralSite ? "neutral" : home ? "home" : "away",
    opponent: { id: them.id, name: them.name, short: them.short, abbrev: them.abbrev, logo: them.logo, color: them.color, rank: them.rank },
    us: us.score, them: them.score,
    result: g.state !== "final" ? null : us.winner ? "W" : them.winner ? "L" : us.score != null && us.score === them.score ? "D" : null,
    venue: g.venue, broadcast: g.broadcast, note: g.note,
  };
}

/**
 * The season's games, oldest first. Out of season ESPN answers with next year's
 * fixtures, and in the playoffs with playoff games only, so the regular season
 * is asked for as well. Soccer keeps results and fixtures on separate addresses.
 */
function readGames({ sport, league }, id) {
  const at = (q = "") => `${SITE}/${league.path}/teams/${id}/schedule${q}`;
  const page = (q, tag) => read(`games:${league.id}:${id}:${tag}`, at(q), 5 * MIN, (raw) => {
    if (!Array.isArray(raw?.events)) throw new Error("espn schedule: no events list");
    return {
      season: { year: num(raw.season?.year), type: num(raw.season?.type), name: text(raw.season?.displayName) },
      games: raw.events.map((e) => shapeGame(e, sport, league, id)),
    };
  });
  return (async () => {
    const first = await page("", "now");
    const off = sport.id !== "soccer" && first.season.type >= 3;
    const more = sport.id === "soccer" ? await page("?fixture=true", "next")
      : off ? await page(`?season=${first.season.year}&seasontype=2`, "regular") : null;
    const byId = new Map([...(more?.games || []), ...first.games].map((g) => [g.id, g]));
    return { season: first.season, offSeason: off && first.season.type === 4, games: [...byId.values()].sort((a, b) => a.start.localeCompare(b.start)) };
  })();
}

function shapePlayer(p) {
  const hurt = p.injuries?.[0];
  return {
    id: String(p.id), name: p.displayName || p.fullName, short: p.shortName || p.displayName,
    number: text(p.jersey), position: text(p.position?.abbreviation), positionName: text(p.position?.displayName || p.position?.name),
    photo: /^https:\/\/a\.espncdn\.com\//.test(p.headshot?.href || "") ? p.headshot.href : null,
    height: text(p.displayHeight), weight: text(p.displayWeight), age: num(p.age),
    from: text([p.birthPlace?.city, p.birthPlace?.state || p.birthPlace?.country].filter(Boolean).join(", ")) || text(p.citizenship),
    college: text(p.college?.shortName || p.college?.name), years: num(p.experience?.years),
    injury: hurt?.status ? { status: hurt.status, since: hurt.date || null } : null,
    // Soccer's player numbers arrive on the squad list and nowhere else.
    stats: flatStats(p.statistics?.splits?.categories),
  };
}
const flatStats = (cats) => (cats || []).reduce((out, c) => {
  for (const s of c.stats || []) if (s?.name && !(s.name in out)) out[s.name] = { label: s.abbreviation || s.shortDisplayName || s.name, value: s.displayValue ?? String(s.value ?? "") };
  return out;
}, {});

const GROUPS = {
  offense: "Offense", defense: "Defense", specialTeam: "Special teams", injuredReserveOrOut: "Injured reserve", suspended: "Suspended", practiceSquad: "Practice squad",
};
const plural = { Guard: "Guards", Forward: "Forwards", Center: "Centers", Goalkeeper: "Goalkeepers", Defender: "Defenders", Midfielder: "Midfielders" };

function readRoster({ sport, league }, id) {
  return read(`roster:${league.id}:${id}`, `${SITE}/${league.path}/teams/${id}/roster`, 30 * MIN, (raw) => {
    if (!Array.isArray(raw?.athletes)) throw new Error("espn roster: no athletes");
    const grouped = raw.athletes[0]?.items;
    let groups;
    if (grouped) groups = raw.athletes.map((g) => ({ name: GROUPS[g.position] || g.position, players: (g.items || []).map(shapePlayer) }));
    else {
      const by = new Map();
      for (const p of raw.athletes.map(shapePlayer)) {
        const name = plural[p.positionName] || p.positionName || "Players";
        by.set(name, [...(by.get(name) || []), p]);
      }
      const order = Object.values(plural);
      groups = [...by].map(([name, players]) => ({ name, players })).sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
    }
    const coach = raw.coach?.[0];
    return {
      groups: groups.filter((g) => g.players.length),
      // ESPN's soccer coaches are years out of date, so they're left out.
      coach: sport.id !== "soccer" && coach ? text(`${coach.firstName || ""} ${coach.lastName || ""}`) : null,
    };
  });
}

/** Every player's season line, keyed by player. ESPN has none of these for soccer. */
function readPlayerStats({ sport, league }, id, season) {
  if (sport.id === "soccer") return Promise.resolve(null);
  const q = season?.type >= 3 && season.year ? `?season=${season.year}&seasontype=2` : "";
  return read(`playerstats:${league.id}:${id}:${q}`, `${SITE}/${league.path}/teams/${id}/athletes/statistics${q}`, 30 * MIN, (raw) => {
    if (!Array.isArray(raw?.results)) throw new Error("espn player stats: no results");
    const players = {};
    for (const group of raw.results) {
      for (const l of group.leaders || []) {
        const pid = String(l.athlete?.id || "");
        if (pid) players[pid] = { ...players[pid], [group.name]: flatStats(l.statistics) };
      }
    }
    return { players };
  });
}

const TABLE = {
  football: [["W", "wins"], ["L", "losses"], ["T", "ties"], ["Pct", "winPercent"], ["Diff", "pointDifferential"], ["Strk", "streak"]],
  basketball: [["W", "wins"], ["L", "losses"], ["Pct", "winPercent"], ["GB", "gamesBehind"], ["Diff", "pointDifferential"], ["Strk", "streak"]],
  baseball: [["W", "wins"], ["L", "losses"], ["Pct", "winPercent"], ["GB", "gamesBehind"], ["Diff", "pointDifferential"], ["Strk", "streak"]],
  hockey: [["GP", "gamesPlayed"], ["W", "wins"], ["L", "losses"], ["OTL", "otLosses"], ["Pts", "points"], ["Diff", "pointDifferential"]],
  soccer: [["P", "gamesPlayed"], ["W", "wins"], ["D", "ties"], ["L", "losses"], ["GD", "pointDifferential"], ["Pts", "points"]],
};
// What a league-wide rank is worth showing for. `low` means fewer is better.
const RANKED = [
  { id: "scored", per: "avgPointsFor", total: "pointsFor" },
  { id: "allowed", per: "avgPointsAgainst", total: "pointsAgainst", low: true },
  { id: "margin", total: "pointDifferential" },
];

/** College football leaves losses and win rate out of its table; they follow from its "12-1". */
function worked(e, name) {
  if (!["losses", "ties", "winPercent"].includes(name)) return undefined;
  const all = e.stats?.find((s) => s.name === "overall");
  const [w, l, t = 0] = String(all?.displayValue ?? all?.summary ?? "").split("-").map(Number);
  if (!Number.isInteger(w) || !Number.isInteger(l) || !(w + l + t)) return undefined;
  const value = name === "losses" ? l : name === "ties" ? t : (w + t / 2) / (w + l + t);
  return { value, displayValue: name === "winPercent" ? value.toFixed(3).replace(/^0/, "") : String(value) };
}

function* leaves(node) {
  if (node?.standings?.entries?.length) yield { name: text(node.name), entries: node.standings.entries };
  for (const c of node?.children || []) yield* leaves(c);
}

function readStandings({ sport, league }, group) {
  // A whole college division is 6 MB; the team's own conference is enough.
  const college = Boolean(league.query);
  if (college && !/^\d{1,6}$/.test(group || "")) return Promise.resolve(null);
  const q = college ? `?group=${group}` : "?level=3";
  return read(`standings:${league.id}:${college ? group : "all"}`, `${STANDINGS}/${league.path}/standings${q}`, 10 * MIN, (raw) => {
    const groups = [...leaves(raw)];
    if (!groups.length) throw new Error("espn standings: no tables");
    const columns = TABLE[sport.id] || TABLE.basketball;
    // Home and away splits reuse the same names further down; the season's own number comes first.
    const stat = (e, name) => e.stats?.find((s) => s.name === name) || worked(e, name);
    // ESPN lists each table in no useful order. Its own rank decides where it gives one, then points, then win rate.
    const value = (e, name) => num(stat(e, name)?.value ?? stat(e, name)?.displayValue);
    const by = sport.id === "soccer" ? (e) => -(value(e, "rank") ?? 99) : (e) => (sport.id === "hockey" ? value(e, "points") : value(e, "winPercent")) ?? -1;
    for (const g of groups) g.entries = [...g.entries].sort((a, b) => by(b) - by(a) || (value(b, "wins") ?? 0) - (value(a, "wins") ?? 0));
    const all = groups.flatMap((g) => g.entries);
    const ranks = college ? [] : RANKED.map(({ id, per, total, low }) => {
      const name = per && all.some((e) => stat(e, per)) ? per : total;
      const rows = all.map((e) => ({ id: String(e.team.id), v: value(e, name), shown: stat(e, name)?.displayValue ?? null }))
        .filter((r) => r.v != null).sort((a, b) => (low ? a.v - b.v : b.v - a.v));
      return { id, perGame: name === per, low: !!low, values: rows.map((r) => ({ id: r.id, value: r.v, shown: r.shown, rank: rows.filter((o) => (low ? o.v < r.v : o.v > r.v)).length + 1 })) };
    });
    return {
      columns: columns.map(([label]) => label),
      ranks,
      tables: groups.map((g) => ({
        name: g.name,
        rows: g.entries.map((e) => ({
          id: String(e.team.id), name: e.team.shortDisplayName || e.team.displayName, abbrev: text(e.team.abbreviation), logo: logoOf(e.team),
          note: text(e.note?.description), overall: text(stat(e, "overall")?.displayValue ?? stat(e, "overall")?.summary)?.split(",")[0] || null, cells: columns.map(([, n]) => stat(e, n)?.displayValue ?? null),
        })),
      })),
    };
  });
}

const BETTING = /\b(bet|bets|betting|bettors?|odds|wagers?|parlays?|sportsbooks?|fantasy|props?|point spread|over\/under|picks against)\b/i;

/** Headlines about the team, without ESPN's betting and fantasy desks. */
function readNews({ league }, id) {
  return read(`news:${league.id}:${id}`, `${SITE}/${league.path}/news?team=${id}&limit=25`, 15 * MIN, (raw) => {
    if (!Array.isArray(raw?.articles)) throw new Error("espn news: no articles");
    return {
      news: raw.articles.flatMap((a) => {
        const url = a.links?.web?.href;
        if (!/^https?:\/\/([a-z0-9-]+\.)*espn\.com\//i.test(url || "") || !a.headline || a.premium || a.type === "Media") return [];
        if (BETTING.test(`${a.headline} ${a.description || ""} ${url}`)) return [];
        return [{ headline: a.headline, about: text(a.description), url: url.replace(/^http:/, "https:"), at: a.published || null }];
      }).slice(0, 5),
    };
  });
}

/** One team's page. Throws only when ESPN won't say who the team is. */
export async function readTeamPage(where, id) {
  const { team: profile, fetchedAt } = await readProfile(where, id);
  const team = { ...profile };
  const missing = [];
  const or = (name, p) => p.catch(() => { missing.push(name); return null; });
  const [games, roster, standings, news] = await Promise.all([
    or("games", readGames(where, id)), or("roster", readRoster(where, id)), or("standings", readStandings(where, team.group)), or("news", readNews(where, id)),
  ]);
  const stats = await or("player stats", readPlayerStats(where, id, games?.season));
  const table = standings?.tables.find((t) => t.rows.some((r) => r.id === id)) || null;
  // Between seasons the team's own page has no record; the final table does.
  if (table && !team.record.total) team.record = { ...team.record, total: table.rows.find((r) => r.id === id).overall };
  return {
    team, missing, fetchedAt,
    season: games?.season || null, offSeason: games?.offSeason || false, games: games?.games || null,
    coach: roster?.coach || null, news: news?.news || [],
    roster: roster?.groups.map((g) => ({
      ...g, players: g.players.map((p) => ({ ...p, stats: stats?.players[p.id] || (Object.keys(p.stats).length ? { season: p.stats } : {}) })),
    })) || null,
    table: table && { ...table, columns: standings.columns },
    ranks: (standings?.ranks || []).flatMap(({ values, ...r }) => {
      const mine = values.find((v) => v.id === id);
      return mine ? [{ ...r, rank: mine.rank, of: values.length, shown: mine.shown, value: mine.value, field: values.map((v) => v.value) }] : [];
    }),
  };
}
