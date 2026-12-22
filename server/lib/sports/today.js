// server/lib/sports/today.js — what's on today for the teams a viewer follows.
import { findLeague, listSports } from "./registry.js";
import { readBoard, readSchedule } from "./espn-client.js";

export function safeZone(tz) {
  try { new Intl.DateTimeFormat("en-CA", { timeZone: tz }); return tz || "UTC"; } catch { return "UTC"; }
}
/** YYYY-MM-DD of a moment on the viewer's own calendar. */
export function localDay(ms, tz) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}
const shift = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const RANK = { live: 0, delayed: 1, final: 2, scheduled: 3, postponed: 4, canceled: 5 };
const byUrgency = (a, b) => RANK[a.state] - RANK[b.state] || a.start.localeCompare(b.start);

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
      for (const e of boards.flatMap((b) => b.events)) {
        if (e.state === "live" || localDay(Date.parse(e.start), tz) === date) seen.set(e.id, e);
      }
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
      const playing = new Set();
      for (const ev of boards.flatMap((b) => b.events)) {
        const mine = [ev.away.id, ev.home.id].filter((id) => ids.has(id));
        if (!mine.length) continue;
        if (localDay(Date.parse(ev.start), tz) !== date && ev.state !== "live") continue;
        events.set(`${code}:${ev.id}`, ev);
        for (const id of mine) playing.add(id);
      }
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
