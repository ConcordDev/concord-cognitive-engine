// server/lib/sports/football.js: quarters, the ball and the down, drives, scoring, player lines.
import { compareStats, num, periodLabel, periodScores, rawSides, sideFinder, statTable } from "./events.js";

const LEADERS = [["passing", /^passing/], ["rushing", /^rushing/], ["receiving", /^receiving/]];

/** ESPN names one player per category for the game on a board, and one per team in some replies. */
function leaders(e, event) {
  const comp = e.competitions?.[0] || {};
  const sideOf = sideFinder(event);
  const { away, home } = rawSides(e);
  const from = [[comp.leaders, null], [away.leaders, "away"], [home.leaders, "home"]];
  const out = [];
  for (const [kind, name] of LEADERS) {
    const seen = new Set();
    for (const [list, side] of from) {
      const l = (list || []).find((x) => name.test(x.name || ""))?.leaders?.[0];
      const who = l?.athlete?.shortName || l?.athlete?.displayName;
      if (!who || !l.displayValue || seen.has(who)) continue;
      seen.add(who);
      out.push({ kind, side: side || sideOf(l.team || l.athlete.team), name: who, line: l.displayValue });
    }
  }
  return out;
}

/**
 * "KC 35" is Kansas City's own 35 and "50" is midfield. ESPN also sends a bare
 * yardLine, but never says whose, so the words are what's read.
 */
export function ballSpot(text, event) {
  const m = /^(?:(.+?)\s+)?(\d{1,2})$/.exec(String(text || "").trim());
  if (!m) return null;
  const yard = Number(m[2]);
  if (yard === 50) return { side: null, yard };
  if (yard > 50 || !m[1]) return null;
  const said = m[1].toLowerCase();
  const teams = ["away", "home"].map((side) => ({ side, abbrev: (event[side].abbrev || "").toLowerCase() }));
  // Plays shorten a few college teams: Colorado is BUFF on the board and "BUF 32" here.
  const short = teams.filter((t) => said.length > 1 && t.abbrev && (t.abbrev.startsWith(said) || said.startsWith(t.abbrev)));
  const of = teams.find((t) => t.abbrev === said) || (short.length === 1 ? short[0] : null);
  return of ? { side: of.side, yard } : null;
}

function situation(s, event, possession) {
  const down = num(s.down);
  const playing = down >= 1 && down <= 4;
  const out = {
    possession,
    down: playing ? s.shortDownDistanceText || null : null,
    toGo: playing ? num(s.distance) : null,
    spotText: s.possessionText || null,
    spot: ballSpot(s.possessionText, event),
    redZone: s.isRedZone === true || (num(s.yardsToEndzone) != null && num(s.yardsToEndzone) > 0 && num(s.yardsToEndzone) <= 20),
    timeouts: num(s.awayTimeouts) == null || num(s.homeTimeouts) == null ? null : { away: num(s.awayTimeouts), home: num(s.homeTimeouts) },
    lastPlay: s.lastPlay?.text || null,
  };
  return out.possession || out.down || out.lastPlay || out.timeouts ? out : null;
}

const inPlay = (e, event) => event.state === "live" && e.status?.type?.name !== "STATUS_HALFTIME";

export function boardDetail(e, event, league) {
  const s = e.competitions?.[0]?.situation;
  const sides = rawSides(e);
  const has = sideFinder(event)({ id: s?.possession }) || (sides.away.possession ? "away" : sides.home.possession ? "home" : null);
  return {
    ...periodScores(e, league),
    leaders: leaders(e, event),
    situation: s && inPlay(e, event) ? situation(s, event, has) : null,
  };
}

const TEAM_STATS = [
  ["firstDowns", "First downs"], ["totalYards", "Total yards"], ["yardsPerPlay", "Yards per play"],
  ["netPassingYards", "Passing yards"], ["completionAttempts", "Completions, attempts"], ["rushingYards", "Rushing yards"], ["rushingAttempts", "Rushes"],
  ["thirdDownEff", "Third downs"], ["fourthDownEff", "Fourth downs"], ["redZoneAttempts", "Red zone"],
  ["sacksYardsLost", "Sacked, yards lost"], ["totalPenaltiesYards", "Penalties, yards"], ["turnovers", "Turnovers"], ["possessionTime", "Time of possession"],
];
const BOX = [
  ["passing", "Passing"], ["rushing", "Rushing"], ["receiving", "Receiving"], ["defensive", "Defense"], ["interceptions", "Interceptions"], ["fumbles", "Fumbles"],
  ["kicking", "Kicking"], ["punting", "Punting"], ["kickReturns", "Kick returns"], ["puntReturns", "Punt returns"],
];

export function eventDetail(raw, event, league) {
  const sideOf = sideFinder(event);
  const when = (p) => ({ period: periodLabel(num(p.period?.number) || 1, league.periods), clock: p.clock?.displayValue || null });

  const box = { away: null, home: null };
  for (const p of raw.boxscore?.players || []) {
    const side = sideOf(p.team);
    if (!side) continue;
    box[side] = BOX.flatMap(([name, label]) => {
      const table = statTable((p.statistics || []).find((s) => s.name === name));
      return table?.players.length ? [{ name: label, table }] : [];
    });
  }

  const now = raw.drives?.current;
  const past = raw.drives?.previous || [];
  const drives = [...past, ...(now && !past.some((d) => d.id === now.id) ? [now] : [])].map((d) => ({
    id: String(d.id), side: sideOf(d.team),
    // While a drive is still going ESPN has no result for it.
    result: d.displayResult || d.shortDisplayResult || d.result || null,
    summary: d.description || null, start: d.start?.text || null, scored: d.isScore === true,
    plays: (d.plays || []).filter((p) => p.text).map((p) => ({
      id: String(p.id), text: p.text, ...when(p), scoring: !!p.scoringPlay,
      down: p.start?.downDistanceText || null, away: num(p.awayScore), home: num(p.homeScore),
    })),
  })).filter((d) => d.plays.length || d.result);

  // A game's own page doesn't always carry the situation, but the last play says where it ended.
  const last = now?.plays?.at(-1);
  if (event.state === "live" && event.detail && !event.detail.situation && last?.end && !/half/i.test(event.statusText || "")) {
    event.detail.situation = situation({ ...last.end, lastPlay: last }, event, sideOf(last.end.team) || sideOf(now.team));
  }

  return {
    teamStats: compareStats(raw, event, TEAM_STATS), box, drives,
    scoring: (raw.scoringPlays || []).filter((p) => p.text).map((p) => ({
      id: String(p.id), text: p.text, ...when(p), side: sideOf(p.team),
      kind: p.scoringType?.displayName || p.type?.text || null, away: num(p.awayScore), home: num(p.homeScore),
    })),
  };
}
