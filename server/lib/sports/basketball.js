// server/lib/sports/basketball.js — quarters (or halves), leaders, player box, plays.
import { compareStats, num, periodLabel, periodScores, rawSides, sideFinder } from "./events.js";

function leader(c) {
  const l = (c.leaders || []).find((x) => /^points/.test(x.name))?.leaders?.[0];
  return l?.athlete ? { name: l.athlete.shortName || l.athlete.displayName, points: l.displayValue } : null;
}

export function boardDetail(e, event, league) {
  const { away, home } = rawSides(e);
  return {
    ...periodScores(e, league),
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
  const sideOf = sideFinder(event);
  const box = { away: null, home: null };
  for (const p of raw.boxscore?.players || []) {
    const side = sideOf(p.team), g = p.statistics?.[0];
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
    teamStats: compareStats(raw, event, TEAM_STATS),
    box,
    plays: (raw.plays || []).filter((p) => p.text).map((p) => ({
      id: String(p.id), text: p.text,
      period: periodLabel(num(p.period?.number) || 1, league.periods),
      clock: p.clock?.displayValue || null,
      side: sideOf(p.team), scoring: !!p.scoringPlay,
      away: num(p.awayScore), home: num(p.homeScore),
    })),
  };
}
