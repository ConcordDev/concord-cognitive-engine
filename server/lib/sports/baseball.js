// server/lib/sports/baseball.js — the inning line, bases and outs, batting and pitching.
import { lineScores, num, rawSides } from "./events.js";

const HALF = { top: "top", bot: "bottom", bottom: "bottom", mid: "middle", middle: "middle", end: "end" };
const nameOf = (a) => a?.shortName || a?.displayName || a?.fullName || null;

function decisions(list) {
  const pick = (key) => (list || []).find((f) => f.name === key)?.athlete?.displayName || null;
  const d = { win: pick("winningPitcher"), loss: pick("losingPitcher"), save: pick("savingPitcher") };
  return d.win || d.loss || d.save ? d : null;
}

export function boardDetail(e, event) {
  const comp = e.competitions?.[0] || {};
  const { away, home } = rawSides(e);
  const a = lineScores(away), h = lineScores(home);
  const started = event.state === "live" || event.state === "final" || event.state === "delayed";
  const innings = Math.max(9, a.length, h.length);
  // An inning a side hasn't batted in is null, which isn't the same as 0 runs.
  const side = (c, row) => ({
    innings: Array.from({ length: innings }, (_, i) => row[i] ?? null),
    hits: started ? num(c.hits) : null, errors: started ? num(c.errors) : null,
  });
  const s = comp.situation;
  const half = event.state === "live" ? HALF[String(event.statusText || "").split(" ")[0].toLowerCase()] || null : null;
  const probable = (c) => {
    const p = c.probables?.[0];
    return p?.athlete ? { name: nameOf(p.athlete), record: p.record || null } : null;
  };
  return {
    innings, inning: event.period, half,
    away: side(away, a), home: side(home, h),
    situation: event.state === "live" && s && s.outs != null ? {
      first: !!s.onFirst, second: !!s.onSecond, third: !!s.onThird,
      outs: num(s.outs), balls: num(s.balls), strikes: num(s.strikes),
      batter: nameOf(s.batter?.athlete), pitcher: nameOf(s.pitcher?.athlete),
    } : null,
    probables: event.state === "scheduled" ? { away: probable(away), home: probable(home) } : null,
    decisions: event.state === "final" ? decisions((e.status?.featuredAthletes) || comp.status?.featuredAthletes) : null,
  };
}

function table(group) {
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

const ordinal = (n) => {
  const t = n % 100;
  return `${n}${t > 10 && t < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}`;
};

export function eventDetail(raw, event) {
  const sideOf = (id) => (String(id) === event.home.id ? "home" : String(id) === event.away.id ? "away" : null);
  const box = { away: null, home: null };
  for (const p of raw.boxscore?.players || []) {
    const side = sideOf(p.team?.id);
    if (!side) continue;
    const g = (type) => table((p.statistics || []).find((s) => (s.type || s.name) === type));
    box[side] = { batting: g("batting"), pitching: g("pitching") };
  }
  // ESPN lists every pitch. A fan wants what each batter did, so keep results only.
  const halves = [];
  for (const p of raw.plays || []) {
    if (p.type?.text !== "Play Result" || !p.text) continue;
    const label = `${p.period?.type || ""} ${ordinal(num(p.period?.number) || 1)}`.trim();
    if (halves.at(-1)?.label !== label) halves.push({ label, plays: [] });
    halves.at(-1).plays.push({
      id: String(p.id), text: p.text, scoring: !!p.scoringPlay, outs: num(p.outs),
      away: num(p.awayScore), home: num(p.homeScore),
    });
  }
  return { box, halves };
}
