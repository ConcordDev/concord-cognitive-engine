// server/lib/sports/espn-client.js
//
// Reads ESPN's public site API. It is undocumented and unkeyed, so every read
// is cached and shared between viewers, and every failure is said out loud.
//
// What's cached is the small shaped result, not ESPN's reply: a baseball game
// detail is over 800 KB and a college scoreboard over 1.5 MB.

import { fetchJsonWithTimeout } from "../external-fetch.js";
import { registerSource, hasSource, getOrThrow, clearSource } from "../feed-cache.js";
import { shapeEvent } from "./events.js";

export const SITE = "https://site.api.espn.com/apis/site/v2/sports";
const SOURCE = "sports-espn";
export const ESPN_DOWN = "espn isn't answering right now. Try again in a minute.";

function ensureSource() {
  if (hasSource(SOURCE)) return;
  registerSource(SOURCE, {
    ttlMs: 30_000, maxKeys: 800, breaker: false, license: "public",
    fetcher: () => { throw new Error("sports-espn: per-call fetcher required"); },
  });
}
export function clearEspnCache() { ensureSource(); clearSource(SOURCE); }

/** Fetch, shape, and keep only the shaped result. Throws when ESPN fails. */
export function read(key, url, ttlMs, shape) {
  ensureSource();
  return getOrThrow(SOURCE, key, {
    ttlMs,
    allowStale: false,
    fetcher: async () => ({ ...shape(await fetchJsonWithTimeout(url)), fetchedAt: new Date().toISOString() }),
  });
}

/**
 * One league's scoreboard. With no date ESPN picks its current day (or the
 * next one with games, out of season) and `date` says which it used.
 * ESPN refuses date ranges, so a date is always a single YYYYMMDD day.
 */
export function readBoard({ sport, league }, date = null) {
  const q = [league.query, date ? `dates=${date}` : null].filter(Boolean).join("&");
  const url = `${SITE}/${league.path}/scoreboard${q ? `?${q}` : ""}`;
  return read(`board:${league.id}:${date || "now"}`, url, 30_000, (raw) => {
    if (!Array.isArray(raw?.events)) throw new Error("espn scoreboard: no events list");
    return {
      date: date ? `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}` : (raw.day?.date || raw.eventsDate?.date || "").slice(0, 10) || null,
      week: raw.week?.number ?? null,
      events: raw.events.map((e) => {
        const event = shapeEvent(e, sport, league);
        return { ...event, detail: sport.module.boardDetail?.(e, event, league) || null };
      }),
    };
  });
}

/** One game: header, box score, plays and recap, shaped by the sport's module. */
export function readEvent({ sport, league }, eventId) {
  const url = `${SITE}/${league.path}/summary?event=${eventId}`;
  return read(`event:${league.id}:${eventId}`, url, 30_000, (raw) => {
    const head = raw?.header?.competitions?.[0];
    if (!head) throw new Error("espn summary: no header");
    const asEvent = {
      ...raw.header, id: raw.header.id || eventId, date: head.date, status: head.status,
      competitions: [{ ...head, venue: raw.gameInfo?.venue, situation: raw.situation || head.situation }],
    };
    const event = shapeEvent(asEvent, sport, league);
    event.detail = sport.module.boardDetail?.(asEvent, event, league) || null;
    return {
      event,
      attendance: raw.gameInfo?.attendance || null,
      recap: shapeRecap(raw.article),
      ...(sport.module.eventDetail?.(raw, event, league) || {}),
    };
  });
}

/** Every team in a league: { id, name, abbrev, place, logo }. */
export function readTeams({ league }) {
  const url = `${SITE}/${league.path}/teams${league.query ? "?limit=1000" : ""}`;
  return read(`teams:${league.id}`, url, 24 * 3_600_000, (raw) => {
    const list = raw?.sports?.[0]?.leagues?.[0]?.teams;
    if (!Array.isArray(list)) throw new Error("espn teams: no list");
    return {
      teams: list.map(({ team: t }) => ({
        id: String(t.id), name: t.displayName, abbrev: t.abbreviation || null,
        place: t.location || null, logo: t.logos?.[0]?.href || null, color: t.color || null, alt: t.alternateColor || null,
      })),
    };
  });
}

/** A team's games still to come, soonest first. */
export function readSchedule({ sport, league }, teamId) {
  const url = `${SITE}/${league.path}/teams/${teamId}/schedule`;
  return read(`schedule:${league.id}:${teamId}`, url, 3_600_000, (raw) => {
    if (!Array.isArray(raw?.events)) throw new Error("espn schedule: no events list");
    return {
      upcoming: raw.events
        .map((e) => shapeEvent({ ...e, status: e.competitions?.[0]?.status }, sport, league))
        .filter((e) => e.state === "scheduled")
        .sort((a, b) => a.start.localeCompare(b.start))
        .slice(0, 20),
    };
  });
}

function shapeRecap(article) {
  if (!article?.headline) return null;
  const paragraphs = String(article.story || article.description || "")
    .replace(/<\/p>/gi, "\n").replace(/<[^>]*(>|$)/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .split("\n").map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);
  // The opening only; the full story is ESPN's.
  let body = "";
  for (const p of paragraphs) {
    if (body && body.length + p.length > 900) break;
    body += body ? `\n${p}` : p;
  }
  return { headline: article.headline, body };
}
