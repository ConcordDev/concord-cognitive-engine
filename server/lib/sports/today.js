// server/lib/sports/today.js — what's on today for the teams a viewer follows.
import { findLeague, listSports } from "./registry.js";
import { readBoard, readSchedule } from "./espn-client.js";
import { addTo, localDay, onDay } from "./events.js";
export { localDay };

export function safeZone(tz) {
  try { new Intl.DateTimeFormat("en-CA", { timeZone: tz }); return tz || "UTC"; } catch { return "UTC"; }
}
const shift = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const RANK = { live: 0, delayed: 1, final: 2, scheduled: 3, postponed: 4, canceled: 5 };
const byUrgency = (a, b) => RANK[a.state] - RANK[b.state] || a.start.localeCompare(b.start);

/** The all-sports view shows who's leading; the full field is on the tournament's own page. */
const trimmed = (e) => (e.kind === "leaderboard" ? { ...e, detail: { ...e.detail, players: e.detail.players.slice(0, 5), courses: [] } } : e);

/** Today's games in every league, grouped, for the all-sports view. */
export async function todayEverywhere(tzInput) {
  const tz = safeZone(tzInput);
  const date = localDay(Date.now(), tz);
  const failed = [];
  const groups = await Promise.all(listSports().flatMap((sport) => sport.leagues.map(async (league) => {
    const found = { sport, league };
    try {
      const boards = [await readBoard(found)];
      // ESPN's current day is a US day. Elsewhere the viewer's day may be on another board.
      if (sport.nav === "day" && boards[0].date !== date) boards.push(await readBoard(found, date.replaceAll("-", "")));
      const seen = new Map();
      for (const e of boards.flatMap((b) => b.events)) { const on = onDay(e, date, tz); if (on) addTo(seen, trimmed(on)); }
      return { sport: sport.id, league: league.id, leagueName: league.name, events: [...seen.values()].sort(byUrgency) };
    } catch {
      failed.push({ league: league.id, name: league.name, sport: sport.id });
      return null;
    }
  })));
  const answered = groups.filter(Boolean);
  return { date, tz, fetchedAt: new Date().toISOString(), failed, allFailed: answered.length === 0, groups: answered.filter((g) => g.events.length) };
}

export async function todayFor(follows, tzInput) {
  const tz = safeZone(tzInput);
  const now = Date.now();
  const date = localDay(now, tz);
  const byLeague = new Map();
  for (const f of follows) {
    if (!byLeague.has(f.league)) byLeague.set(f.league, new Set());
    byLeague.get(f.league).add(f.teamId);
  }

  const failed = [], events = new Map(), next = [];
  await Promise.all([...byLeague].map(async ([code, ids]) => {
    const found = findLeague(code);
    if (!found) return;
    try {
      // ESPN files games under the US day, so the viewer's today can sit on
      // the board before or after. A game still running from last night counts.
      const boards = await Promise.all([-1, 0, 1].map((n) => readBoard(found, shift(date, n).replaceAll("-", ""))));
      const playing = new Set(), mine = new Map();
      for (const ev of boards.flatMap((b) => b.events)) {
        const on = onDay(ev, date, tz, ids);
        if (!on) continue;
        addTo(mine, on);
        for (const id of [ev.away?.id, ev.home?.id]) if (ids.has(id)) playing.add(id);
      }
      for (const ev of mine.values()) events.set(`${code}:${ev.id}`, ev);
      // Players have no schedule of their own to look ahead in.
      if (found.sport.follows === "player") return;
      await Promise.all([...ids].filter((id) => !playing.has(id)).map(async (teamId) => {
        const { upcoming } = await readSchedule(found, teamId);
        const event = upcoming.find((e) => Date.parse(e.start) > now);
        if (event) next.push({ teamId, league: code, event });
      }));
    } catch {
      failed.push({ league: code, name: found.league.name });
    }
  }));

  return {
    date, tz, fetchedAt: new Date(now).toISOString(), failed,
    allFailed: byLeague.size > 0 && failed.length === byLeague.size && events.size === 0,
    events: [...events.values()].sort(byUrgency),
    next: next.sort((a, b) => a.event.start.localeCompare(b.event.start)),
  };
}
