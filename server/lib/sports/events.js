// server/lib/sports/events.js
//
// The one event shape every sport shares. `kind` says how to read it:
//   match        two sides (every sport built so far)
//   tournament   many matches between players (tennis)
//   leaderboard  one ranked field, no two sides (golf)
// Only named fields are copied across, so ESPN's betting blocks never are.

const BY_NAME = {
  STATUS_POSTPONED: "postponed", STATUS_CANCELED: "canceled", STATUS_ABANDONED: "canceled", STATUS_FORFEIT: "final",
  STATUS_SUSPENDED: "delayed", STATUS_DELAYED: "delayed", STATUS_RAIN_DELAY: "delayed",
};
const BY_STATE = { pre: "scheduled", in: "live", post: "final" };

export function eventState(type = {}) {
  return BY_NAME[type.name] || BY_STATE[type.state] || "scheduled";
}

/** YYYY-MM-DD of a moment on a given calendar. */
export function localDay(ms, tz) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}
/** ESPN files play under the US Eastern day. */
export const ESPN_ZONE = "America/New_York";

export const num = (v) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** ESPN gives period scores as { value } on boards and { displayValue } in game detail. */
export const lineScores = (c) => (c?.linescores || []).map((l) => num(l.value ?? l.displayValue));

function shapeSide(c, showScore) {
  const t = c?.team || {};
  const rank = num(c?.curatedRank?.current);
  return {
    id: t.id != null ? String(t.id) : null,
    name: t.displayName || t.name || "To be decided",
    short: t.shortDisplayName || t.name || t.abbreviation || "TBD",
    abbrev: t.abbreviation || null,
    color: /^[0-9a-f]{6}$/i.test(t.color || "") ? t.color.toLowerCase() : null,
    logo: t.logo || t.logos?.[0]?.href || null,
    // Before a game, and when one is postponed, ESPN sends "0". That isn't a score.
    score: showScore ? num(typeof c?.score === "object" ? c.score?.value : c?.score) : null,
    winner: c?.winner === true,
    record: c?.records?.[0]?.summary || c?.record?.[0]?.displayValue || c?.record?.[0]?.summary || null,
    rank: rank && rank <= 25 ? rank : null, // 99 means unranked
  };
}

export function shapeEvent(e, sport, league) {
  const comp = e.competitions?.[0] || {};
  const cs = comp.competitors || [];
  const status = e.status || comp.status || {};
  const state = eventState(status.type);
  const showScore = state === "live" || state === "final" || state === "delayed";
  const home = cs.find((c) => c.homeAway === "home") || cs[0];
  const away = cs.find((c) => c.homeAway === "away") || cs[1];
  return {
    id: String(e.id), kind: "match",
    sport: sport.id, league: league.id, leagueName: league.name,
    start: new Date(e.date || comp.date).toISOString(),
    timeTbd: state === "scheduled" && (comp.timeValid === false || status.type?.shortDetail === "TBD"),
    state,
    statusText: status.type?.shortDetail || status.type?.description || null,
    period: num(status.period),
    clock: status.displayClock || null,
    venue: comp.venue?.fullName || null,
    city: comp.venue?.address?.city || null,
    broadcast: comp.broadcast || null,
    note: comp.notes?.find((n) => n.headline)?.headline || null,
    away: shapeSide(away, showScore),
    home: shapeSide(home, showScore),
  };
}

const flagOf = (f) => { const url = typeof f === "string" ? f : f?.href; return /^https:\/\/a\.espncdn\.com\/i\/teamlogos\//.test(url || "") ? url : null; };
/** Someone who plays for themselves: a tennis player or a golfer. */
export function shapePerson(a, id = a?.id) {
  return {
    id: /^\d+$/.test(String(id ?? "")) ? String(id) : null, name: a?.displayName || "To be decided", short: a?.shortName || a?.shortname || a?.displayName || "TBD",
    country: a?.flag?.alt || a?.flagAltText || null, flag: flagOf(a?.flag),
  };
}

/** Everyone in an event, as ids to match against who a viewer follows. */
const inIt = (list, ids) => list.some((p) => ids.has(p.id));

/**
 * The part of an event that's on a viewer's day, or null. With `ids`, only the
 * part those teams or players are in. A tournament keeps that day's matches; a
 * leaderboard is on every day it's played.
 */
export function onDay(event, date, tz, ids = null) {
  const on = (e) => e.state === "live" || localDay(Date.parse(e.start), tz) === date;
  if (event.kind === "tournament") {
    const matches = event.detail.matches.filter((m) => on(m) && (!ids || m.sides.some((s) => inIt(s.players, ids))));
    return matches.length ? { ...event, state: stateOf(matches), detail: { ...event.detail, matches } } : null;
  }
  if (event.kind === "leaderboard") {
    const open = event.state === "live" || (date >= localDay(Date.parse(event.start), ESPN_ZONE) && date <= localDay(Date.parse(event.end), ESPN_ZONE));
    const players = ids ? event.detail.players.filter((p) => inIt(p.players, ids)) : event.detail.players;
    return open && (!ids || players.length) ? { ...event, detail: { ...event.detail, players } } : null;
  }
  return on(event) && (!ids || ids.has(event.away.id) || ids.has(event.home.id)) ? event : null;
}

/** A tournament is live when any of its matches is, and over when they all are. */
export function stateOf(matches) {
  if (matches.some((m) => m.state === "live")) return "live";
  return matches.every((m) => m.state === "final" || m.state === "canceled") ? "final" : matches.some((m) => m.state === "delayed") ? "delayed" : "scheduled";
}

/** The same tournament read from two days' boards, as one. */
export function addTo(events, event) {
  const had = events.get(event.id);
  if (!had || event.kind !== "tournament") { events.set(event.id, event); return; }
  const matches = [...new Map([...had.detail.matches, ...event.detail.matches].map((m) => [m.id, m])).values()].sort((a, b) => a.start.localeCompare(b.start));
  events.set(event.id, { ...had, state: stateOf(matches), detail: { ...had.detail, matches } });
}

/** The raw home/away competitors, for a sport module that needs more of them. */
export function rawSides(e) {
  const cs = e.competitions?.[0]?.competitors || [];
  return {
    away: cs.find((c) => c.homeAway === "away") || cs[1] || {},
    home: cs.find((c) => c.homeAway === "home") || cs[0] || {},
  };
}

/** Which side of `event` ESPN means by a team: its id where there is one, else its letters. */
export const sideFinder = (event) => (team) => {
  if (!team) return null;
  if (team.id != null) return String(team.id) === event.home.id ? "home" : String(team.id) === event.away.id ? "away" : null;
  if (!team.abbreviation) return null;
  return team.abbreviation === event.home.abbrev ? "home" : team.abbreviation === event.away.abbrev ? "away" : null;
};

export function periodLabel(n, regulation) {
  if (n <= regulation) return regulation === 2 ? `${n}H` : String(n);
  const ot = n - regulation;
  return ot === 1 ? "OT" : `${ot}OT`;
}

/** Points by quarter or half. A period not played yet is null, which isn't 0. */
export function periodScores(e, league) {
  const { away, home } = rawSides(e);
  const a = lineScores(away), h = lineScores(home);
  const count = Math.max(league.periods, a.length, h.length);
  const pad = (row) => Array.from({ length: count }, (_, i) => row[i] ?? null);
  return { periods: Array.from({ length: count }, (_, i) => periodLabel(i + 1, league.periods)), away: pad(a), home: pad(h) };
}

/** Both teams' totals side by side, in the order given; a stat neither has is left out. */
export function compareStats(raw, event, list) {
  const sideOf = sideFinder(event), teams = {};
  for (const t of raw.boxscore?.teams || []) teams[sideOf(t.team)] = t.statistics || [];
  const stat = (side, key) => (teams[side] || []).find((s) => (key instanceof RegExp ? key.test(s.name) : s.name === key))?.displayValue ?? null;
  return list.map(([key, label]) => ({ label, away: stat("away", key), home: stat("home", key) }))
    .filter((s) => s.away != null || s.home != null);
}

/** One group of player lines from a box score. */
export function statTable(group) {
  if (!group) return null;
  return {
    columns: group.labels || group.names || [],
    players: (group.athletes || []).filter((a) => (a.stats || []).length > 0).map((a) => ({
      id: a.athlete?.id || null, name: a.athlete?.displayName || "", short: a.athlete?.shortName || null,
      position: a.athlete?.position?.abbreviation || null, starter: !!a.starter, stats: a.stats,
    })),
    totals: group.totals?.length ? group.totals : null,
  };
}
