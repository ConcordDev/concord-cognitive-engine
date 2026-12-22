// server/lib/sports/today.js — what's on today for the teams a viewer follows.
import { findLeague } from "./registry.js";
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
    events: [...events.values()].sort((a, b) => RANK[a.state] - RANK[b.state] || a.start.localeCompare(b.start)),
    next: next.sort((a, b) => a.event.start.localeCompare(b.event.start)),
  };
}
