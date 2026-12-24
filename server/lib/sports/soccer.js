// server/lib/sports/soccer.js: goals and cards by the minute, line-ups, the two teams compared, shootouts.
import { compareStats, num, rawSides, sideFinder } from "./events.js";

const HOW = { "Goal - Header": "Header", "Goal - Volley": "Volley", "Goal - Free-kick": "Free kick", "Penalty - Scored": "Penalty", "Own Goal": "Own goal" };
const nameOf = (a) => a?.shortName || a?.displayName || null;

/** One number per side, or null unless ESPN sends both. */
function both({ away, home }, field) {
  const a = num(away[field]), h = num(home[field]);
  return a == null || h == null ? null : { away: a, home: h };
}

export function boardDetail(e, event) {
  const sides = rawSides(e), sideOf = sideFinder(event);
  const started = event.state === "live" || event.state === "final" || event.state === "delayed";
  // Shootout kicks are listed with the goals but aren't part of the score.
  const list = started ? (e.competitions?.[0]?.details || []).filter((d) => !d.shootout) : [];
  const line = (d) => ({ side: sideOf(d.team), name: nameOf(d.athletesInvolved?.[0]), minute: d.clock?.displayValue || null });
  return {
    goals: list.filter((d) => d.scoringPlay).map((d) => ({ ...line(d), how: HOW[d.type?.text] || null })),
    reds: list.filter((d) => d.redCard).map(line),
    shootout: started ? both(sides, "shootoutScore") : null,
    aggregate: started ? both(sides, "aggregateScore") : null,
  };
}

/**
 * Where each numbered place stands, back to front and left to right, as you'd
 * see it from behind the goal. ESPN numbers places by formation; its position
 * names don't agree with them, so the numbers are what's used.
 */
const SHAPES = {
  "4-4-2": [[3, 6, 5, 2], [11, 8, 4, 7], [9, 10]], "4-2-3-1": [[3, 6, 5, 2], [4, 8], [11, 10, 7], [9]], "4-3-3": [[3, 6, 5, 2], [8, 4, 7], [11, 9, 10]],
  "4-1-4-1": [[3, 6, 5, 2], [4], [11, 10, 8, 7], [9]], "4-5-1": [[3, 6, 5, 2], [11, 8, 10, 4, 7], [9]], "4-2-2-2": [[3, 6, 5, 2], [8, 4], [11, 7], [9, 10]],
  "5-3-2": [[3, 4, 5, 6, 2], [11, 8, 7], [9, 10]], "3-5-2": [[4, 5, 6], [3, 8, 11, 7, 2], [9, 10]], "3-4-3": [[4, 5, 6], [3, 8, 7, 2], [11, 9, 10]],
  "3-4-2-1": [[4, 5, 6], [3, 8, 7, 2], [11, 10], [9]], "3-1-4-2": [[6, 4, 5], [8], [3, 11, 7, 2], [10, 9]],
  "3-5-1-1": [[4, 5, 6], [3, 8, 11, 7, 2], [10], [9]], "3-4-1-2": [[4, 5, 6], [3, 8, 7, 2], [9], [11, 10]],
  "5-4-1": [[3, 4, 5, 6, 2], [11, 10, 8, 7], [9]], "4-3-2-1": [[3, 6, 5, 2], [7, 4, 8], [11, 10], [9]], "4-4-1-1": [[3, 6, 5, 2], [11, 8, 4, 7], [10], [9]],
  "4-1-3-2": [[3, 6, 5, 2], [4], [11, 8, 7], [10, 9]], "4-1-2-1-2": [[3, 6, 5, 2], [4], [11, 7], [8], [9, 10]],
};

function lineup(r, changes) {
  const squad = (r?.roster || []).filter((p) => p.athlete?.displayName).map((p) => {
    const id = p.athlete.id ? String(p.athlete.id) : null, c = changes.get(id) || {};
    return {
      place: num(p.formationPlace), starter: !!p.starter,
      player: {
        id, name: p.athlete.displayName, short: nameOf(p.athlete), number: p.jersey || null, keeper: p.position?.abbreviation === "G",
        goals: c.goals || 0, yellow: c.yellow || null, red: c.red || null, off: c.off || null, on: c.on || null, for: c.for || null,
      },
    };
  });
  const starters = squad.filter((p) => p.starter);
  if (!starters.length) return null;
  const at = new Map(starters.map((p) => [p.place, p.player]));
  const rows = SHAPES[r.formation] ? [[1], ...SHAPES[r.formation]].map((row) => row.map((n) => at.get(n))) : null;
  return {
    formation: r.formation || null,
    rows: rows && at.size === 11 && rows.flat().every(Boolean) ? rows : null,
    starters: starters.map((p) => p.player),
    bench: squad.filter((p) => !p.starter).map((p) => p.player),
  };
}

const KIND = { "Yellow Card": "yellow", "Red Card": "red", Substitution: "sub", "Penalty - Saved": "miss", "Penalty - Missed": "miss" };
const BREAK = { Halftime: "Half time", "End Regular Time": "Full time", "End Extra Time": "End of extra time" };

function timeline(raw, sideOf) {
  const score = { away: 0, home: 0 };
  return (raw.keyEvents || []).filter((k) => !k.shootout).flatMap((k) => {
    const type = k.type?.text, kind = k.scoringPlay ? "goal" : BREAK[type] ? "break" : KIND[type];
    if (!kind) return [];
    const side = sideOf(k.team), [one, two] = (k.participants || []).map((p) => p.athlete);
    if (kind === "goal" && side) score[side] += 1;
    const how = kind === "goal" ? HOW[type] || null
      : kind === "miss" ? (type.endsWith("Saved") ? "Penalty saved" : "Penalty missed")
        : kind === "red" && /second yellow/i.test(k.text || "") ? "Second yellow" : null;
    return [{
      id: String(k.id), kind, side, minute: k.clock?.displayValue || null, how, text: BREAK[type] || k.text || k.shortText || type,
      playerId: one?.id ? String(one.id) : null, name: one?.displayName || null, other: two?.displayName || null, ...score,
    }];
  });
}

/** What happened to each player, for the marks beside their name on the line-up. */
function changesFrom(events) {
  const by = new Map();
  const of = (id) => { if (!by.has(id)) by.set(id, {}); return by.get(id); };
  for (const x of events) {
    if (!x.playerId) continue;
    const p = of(x.playerId);
    if (x.kind === "goal" && x.how !== "Own goal") p.goals = (p.goals || 0) + 1;
    if (x.kind === "yellow" || x.kind === "red") p[x.kind] = x.minute;
    if (x.kind === "sub") Object.assign(p, { on: x.minute, for: x.other });
  }
  return by;
}

const TEAM_STATS = [
  ["possession", "Possession"], ["totalShots", "Shots"], ["shotsOnTarget", "On target"], ["wonCorners", "Corners"], ["passes", "Passes completed"],
  ["foulsCommitted", "Fouls"], ["offsides", "Offsides"], ["saves", "Saves"], ["totalTackles", "Tackles"], ["interceptions", "Interceptions"],
];
/** ESPN rounds shares to one digit (0.7), so passes are given as the counts it also sends. */
function withShares(raw) {
  return { boxscore: { teams: (raw.boxscore?.teams || []).map((t) => {
    const of = (name) => (t.statistics || []).find((s) => s.name === name)?.displayValue;
    const extra = [];
    if (of("possessionPct") != null) extra.push({ name: "possession", displayValue: `${of("possessionPct")}%` });
    if (of("accuratePasses") != null && of("totalPasses") != null) extra.push({ name: "passes", displayValue: `${of("accuratePasses")} of ${of("totalPasses")}` });
    return { ...t, statistics: [...(t.statistics || []), ...extra] };
  }) } };
}

export function eventDetail(raw, event) {
  const sideOf = sideFinder(event);
  const events = timeline(raw, sideOf), changes = changesFrom(events);
  for (const k of raw.keyEvents || []) {
    const off = k.type?.text === "Substitution" && k.participants?.[1]?.athlete?.id;
    if (off) changes.set(String(off), { ...changes.get(String(off)), off: k.clock?.displayValue || null });
  }
  const lineups = { away: null, home: null };
  for (const r of raw.rosters || []) { const side = sideOf(r.team); if (side) lineups[side] = lineup(r, changes); }
  return {
    timeline: events, lineups, teamStats: compareStats(withShares(raw), event, TEAM_STATS),
    shootout: (raw.shootout || []).flatMap((t) => (t.shots || []).map((s) => ({ s, side: sideOf(t) })))
      .sort((a, b) => a.s.shotNumber - b.s.shotNumber || Number(a.s.id) - Number(b.s.id))
      .map(({ s, side }) => ({ id: String(s.id), side, name: s.player || null, scored: s.didScore === true })),
    commentary: (raw.commentary || []).filter((c) => c.text).map((c, i) => ({ id: String(c.sequence ?? i), minute: c.time?.displayValue || null, text: c.text })),
  };
}
