// server/lib/sports/events.js
//
// The one event shape every sport shares. `kind` says how to read it:
//   match        two sides (every sport built so far)
//   tournament   many matches between players (tennis)
//   leaderboard  one ranked field, no two sides (golf)
// Only named fields are copied across, so ESPN's betting blocks never are.

const BY_NAME = {
  STATUS_POSTPONED: "postponed", STATUS_CANCELED: "canceled", STATUS_FORFEIT: "final",
  STATUS_SUSPENDED: "delayed", STATUS_DELAYED: "delayed", STATUS_RAIN_DELAY: "delayed",
};
const BY_STATE = { pre: "scheduled", in: "live", post: "final" };

export function eventState(type = {}) {
  return BY_NAME[type.name] || BY_STATE[type.state] || "scheduled";
}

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

/** The raw home/away competitors, for a sport module that needs more of them. */
export function rawSides(e) {
  const cs = e.competitions?.[0]?.competitors || [];
  return {
    away: cs.find((c) => c.homeAway === "away") || cs[1] || {},
    home: cs.find((c) => c.homeAway === "home") || cs[0] || {},
  };
}
