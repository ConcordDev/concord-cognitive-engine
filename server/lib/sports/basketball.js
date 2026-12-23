// server/lib/sports/basketball.js — quarters (or halves), leaders, player box, plays.
import { lineScores, num, rawSides } from "./events.js";

export function periodLabel(n, regulation) {
  if (n <= regulation) return regulation === 2 ? `${n}H` : String(n);
  const ot = n - regulation;
  return ot === 1 ? "OT" : `${ot}OT`;
}

function leader(c) {
  const l = (c.leaders || []).find((x) => /^points/.test(x.name))?.leaders?.[0];
  return l?.athlete ? { name: l.athlete.shortName || l.athlete.displayName, points: l.displayValue } : null;
}

export function boardDetail(e, event, league) {
  const { away, home } = rawSides(e);
  const a = lineScores(away), h = lineScores(home);
  const count = Math.max(league.periods, a.length, h.length);
  const pad = (row) => Array.from({ length: count }, (_, i) => row[i] ?? null);
  return {
    periods: Array.from({ length: count }, (_, i) => periodLabel(i + 1, league.periods)),
    away: pad(a), home: pad(h),
    leaders: { away: leader(away), home: leader(home) },
  };
}

const TEAM_STATS = [
  [/^fieldGoalsMade/, "Field goals"], [/^threePointFieldGoalsMade/, "Three-pointers"], [/^freeThrowsMade/, "Free throws"],
  ["totalRebounds", "Rebounds"], ["offensiveRebounds", "Offensive rebounds"], ["assists", "Assists"],
  ["steals", "Steals"], ["blocks", "Blocks"], [/^(totalTurnovers|turnovers)$/, "Turnovers"],
  ["fastBreakPoints", "Fast-break points"], ["pointsInPaint", "Points in the paint"], ["fouls", "Fouls"],
];

export function eventDetail(raw, event, league) {
  const sideOf = (id) => (String(id) === event.home.id ? "home" : String(id) === event.away.id ? "away" : null);
  const teams = {};
  for (const t of raw.boxscore?.teams || []) teams[sideOf(t.team?.id)] = t.statistics || [];
  const stat = (side, key) => (teams[side] || []).find((s) => (key instanceof RegExp ? key.test(s.name) : s.name === key))?.displayValue ?? null;

  const box = { away: null, home: null };
  for (const p of raw.boxscore?.players || []) {
    const side = sideOf(p.team?.id), g = p.statistics?.[0];
    if (!side || !g) continue;
    box[side] = {
      columns: g.labels || g.names || [],
      players: (g.athletes || []).map((a) => ({
        id: a.athlete?.id || null, name: a.athlete?.displayName || "", short: a.athlete?.shortName || null,
        position: a.athlete?.position?.abbreviation || null,
        starter: !!a.starter, played: !a.didNotPlay && (a.stats || []).length > 0, stats: a.stats || [],
      })),
      totals: g.totals?.length ? g.totals : null,
    };
  }
  return {
    teamStats: TEAM_STATS.map(([key, label]) => ({ label, away: stat("away", key), home: stat("home", key) }))
      .filter((s) => s.away != null || s.home != null),
    box,
    plays: (raw.plays || []).filter((p) => p.text).map((p) => ({
      id: String(p.id), text: p.text,
      period: periodLabel(num(p.period?.number) || 1, league.periods),
      clock: p.clock?.displayValue || null,
      side: sideOf(p.team?.id), scoring: !!p.scoringPlay,
      away: num(p.awayScore), home: num(p.homeScore),
    })),
  };
}
