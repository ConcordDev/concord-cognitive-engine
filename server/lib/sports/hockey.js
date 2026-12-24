// server/lib/sports/hockey.js: goals by period, shots, goalies, goals with their assists, penalties, the shootout.
import { compareStats, num, periodScores, rawSides, sideFinder, statTable } from "./events.js";

const REGULATION = 3, PLAYOFFS = 3;
const nameOf = (a) => a?.shortName || a?.displayName || null;
const seasonPart = (e) => num(e.season?.type) ?? num(e.season?.type?.type);

/** The fifth period settles a season game by shootout. In the playoffs it's a second overtime. */
function label(n, playoffs) {
  if (n <= REGULATION) return String(n);
  if (n === 4) return "OT";
  return playoffs ? `${n - REGULATION}OT` : "SO";
}

const stat = (c, name) => num((c.statistics || []).find((s) => s.name === name)?.displayValue);

/** The board has saves, not shots. A shot on goal is saved or it's a goal, so the other side's saves plus this side's goals is the count. */
function shots({ away, home }) {
  const of = (mine, theirs) => {
    const saves = stat(theirs, "saves"), goals = stat(mine, "goals");
    return saves == null || goals == null ? null : saves + goals;
  };
  const a = of(away, home), h = of(home, away);
  return a == null || h == null ? null : { away: a, home: h };
}

function goalies(e, event) {
  const { away, home } = rawSides(e);
  if (event.state === "scheduled") {
    const starter = (c) => {
      const p = (c.probables || []).find((x) => x.name === "probableStartingGoalie");
      const name = nameOf(p?.athlete);
      return name ? { name, line: p.record || null, role: p.status?.type === "confirmed" ? "confirmed" : "expected" } : null;
    };
    const a = starter(away), h = starter(home);
    return a || h ? { away: a, home: h } : null;
  }
  // Mid-game ESPN still lists who was meant to start, which isn't who's in goal after a change.
  if (event.state !== "final") return null;
  const sideOf = sideFinder(event), out = { away: null, home: null };
  for (const f of e.status?.featuredAthletes || e.competitions?.[0]?.status?.featuredAthletes || []) {
    const role = { winningGoalie: "won", losingGoalie: "lost" }[f.name];
    const side = role && sideOf(f.team || f.athlete?.team), name = nameOf(f.athlete);
    if (!side || !name) continue;
    const saves = stat(f, "saves"), pct = (f.statistics || []).find((s) => s.name === "savePct")?.displayValue;
    out[side] = { name, line: saves == null ? null : [`${saves} ${saves === 1 ? "save" : "saves"}`, pct].filter(Boolean).join(", "), role };
  }
  return out.away || out.home ? out : null;
}

export function boardDetail(e, event) {
  const rows = periodScores(e, { periods: REGULATION });
  const playoffs = seasonPart(e) === PLAYOFFS;
  const started = event.state === "live" || event.state === "final" || event.state === "delayed";
  return {
    ...rows, periods: rows.periods.map((_, i) => label(i + 1, playoffs)),
    shots: started ? shots(rawSides(e)) : null,
    goalies: goalies(e, event),
  };
}

const TEAM_STATS = [
  ["shotsTotal", "Shots on goal"], ["powerPlays", "Power plays"], ["hits", "Hits"], ["blockedShots", "Blocked shots"],
  ["faceoffPercent", "Faceoffs won"], ["takeaways", "Takeaways"], ["giveaways", "Giveaways"],
  ["penaltyMinutes", "Penalty minutes"], ["shortHandedGoals", "Short-handed goals"],
];
// ESPN's "S" is shots on goal. Its "SOG" is shootout goals, so that one is never read.
const NAMED = { S: "SOG" };
const SKATER = ["G", "A", "+/-", "S", "TOI", "PPTOI", "HT", "BS", "PIM", "FO%", "TK", "GV"];
const BOX = [["forwards", "Forwards", SKATER], ["defenses", "Defense", SKATER], ["goalies", "Goalies", ["SV", "SA", "SV%", "GA", "TOI", "PIM"]]];
const HOW = { "Power Play": "Power play", Shorthanded: "Short-handed", "Empty Net": "Empty net" };

/** ESPN sends 21 columns in no useful order; these are the ones a box score is read for. */
function pick(table, columns) {
  if (!table) return null;
  const at = columns.map((c) => table.columns.indexOf(c)).filter((i) => i >= 0);
  const [won, lost, pct] = ["FW", "FL", "FO%"].map((c) => table.columns.indexOf(c));
  const take = (row) => at.map((i) => (i === pct && !num(row[won]) && !num(row[lost]) ? "" : row[i] ?? ""));
  return {
    columns: at.map((i) => NAMED[table.columns[i]] || table.columns[i]), totals: null,
    players: table.players.map((p) => ({ ...p, stats: take(p.stats) })),
  };
}

/** Power plays read as one thing, "1 of 3", but ESPN sends two. */
function withPowerPlays(raw) {
  return { boxscore: { teams: (raw.boxscore?.teams || []).map((t) => {
    const of = (name) => (t.statistics || []).find((s) => s.name === name)?.displayValue;
    const goals = of("powerPlayGoals"), chances = of("powerPlayOpportunities"), faceoffs = of("faceoffPercent");
    return { ...t, statistics: [
      ...(t.statistics || []).filter((s) => s.name !== "faceoffPercent"),
      ...(goals != null && chances != null ? [{ name: "powerPlays", displayValue: `${goals} of ${chances}` }] : []),
      ...(faceoffs != null ? [{ name: "faceoffPercent", displayValue: `${faceoffs}%` }] : []),
    ] };
  }) } };
}

const player = (p, total) => ({ id: p.athlete?.id ? String(p.athlete.id) : null, name: p.athlete?.displayName || null, total: num(total) });

export function eventDetail(raw, event) {
  const sideOf = sideFinder(event);
  const playoffs = seasonPart(raw.header || {}) === PLAYOFFS;
  const when = (p) => ({ period: label(num(p.period?.number) || 1, playoffs), clock: p.clock?.displayValue || null });
  const all = (raw.plays || []).filter((p) => p.text);
  const inShootout = (p) => p.period?.displayValue === "SO" || (!playoffs && num(p.period?.number) >= 5);
  const score = (p) => ({ away: num(p.awayScore), home: num(p.homeScore) });

  const box = { away: null, home: null };
  for (const p of raw.boxscore?.players || []) {
    const side = sideOf(p.team);
    if (!side) continue;
    box[side] = BOX.flatMap(([name, title, columns]) => {
      const table = pick(statTable((p.statistics || []).find((s) => s.name === name)), columns);
      return table?.players.length ? [{ name: title, table }] : [];
    });
  }

  const featured = raw.header?.competitions?.[0]?.status?.featuredAthletes || [];
  return {
    teamStats: compareStats(withPowerPlays(raw), event, TEAM_STATS), box,
    goals: all.filter((p) => p.scoringPlay && !inShootout(p)).map((p) => {
      const who = p.participants || [], scorer = who.find((x) => x.type === "scorer");
      return {
        id: String(p.id), ...when(p), side: sideOf(p.team), text: p.text, how: HOW[p.strength?.text] || null, ...score(p),
        scorer: scorer?.athlete ? player(scorer, scorer.ytdGoals) : null,
        assists: who.filter((x) => x.type === "assister" && x.athlete).map((x) => player(x, x.ytdAssists)),
      };
    }),
    shootout: all.filter((p) => inShootout(p) && (p.shootingPlay || p.scoringPlay || /attempt/i.test(p.type?.text || ""))).map((p) => ({
      id: String(p.id), side: sideOf(p.team), name: p.participants?.[0]?.athlete?.displayName || null, scored: !!p.scoringPlay, text: p.text,
    })),
    penalties: all.filter((p) => p.type?.penaltyMinutes).map((p) => {
      const [by, on] = p.participants || [];
      return {
        id: String(p.id), ...when(p), side: sideOf(p.team), name: by?.athlete?.displayName || null, call: p.type.text,
        on: on?.athlete?.displayName || null, minutes: num(p.type.penaltyMinutes), kind: p.type.penaltyType || null,
      };
    }),
    stars: ["firstStar", "secondStar", "thirdStar"].flatMap((name) => {
      const f = featured.find((x) => x.name === name);
      return f?.athlete?.displayName ? [{ id: f.athlete.id ? String(f.athlete.id) : null, name: f.athlete.displayName, side: sideOf(f.team || f.athlete.team) }] : [];
    }),
    plays: all.map((p) => ({
      id: String(p.id), text: p.text, ...when(p), side: sideOf(p.team), ...(inShootout(p) ? { away: null, home: null } : score(p)),
      kind: p.scoringPlay ? "goal" : p.type?.penaltyMinutes ? "penalty" : p.type?.text === "Shot" ? "shot" : "other",
    })),
  };
}
