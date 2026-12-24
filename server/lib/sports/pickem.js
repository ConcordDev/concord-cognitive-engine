// server/lib/sports/pickem.js: picking winners of real games, for fun.
//
// Free, always: nothing is staked and nothing is won. Every rule is kept here
// rather than on the screen: a pick closes at the game's start time on the
// server's clock, and only ESPN's own final result settles it.

import { randomInt } from "node:crypto";
import { findLeague } from "./registry.js";
import { readBoard, readEvent } from "./espn-client.js";
import { ESPN_ZONE, localDay } from "./events.js";

const DAY = 86_400_000;
export const PICK_LIMIT = 3000, GROUP_LIMIT = 20, MEMBER_LIMIT = 50;
const isId = (v) => /^\d+$/.test(String(v ?? ""));
const compact = (day) => day.replaceAll("-", "");

// ── What can be picked ──────────────────────────────────────────────────

const team = (s) => ({ id: s.id, name: s.name, short: s.short, logo: s.logo, color: s.color, record: s.record, score: s.score });

/** { winner: choice id } once it's decided, { off: why } when it doesn't count, or null. */
function matchResult(e) {
  if (e.state === "canceled") return { off: "Cancelled" };
  if (e.state === "postponed") return { off: "Postponed", maybe: true };
  if (e.state !== "final") return null;
  const { away, home } = e, soccer = e.sport === "soccer", pens = e.detail?.shootout;
  const ahead = (a, h) => (a > h ? away.id : h > a ? home.id : null);
  // A tie over two legs flags who goes through, which isn't always who won on the day.
  const winner = pens && pens.away !== pens.home ? ahead(pens.away, pens.home)
    : soccer && away.score != null && home.score != null ? ahead(away.score, home.score) || "draw"
      : away.winner ? away.id : home.winner ? home.id : ahead(away.score, home.score);
  if (/forfeit|abandon/i.test(e.statusText || "") && !away.winner && !home.winner) return { off: "No result" };
  if (!winner) return { off: "Ended level" };
  const top = Math.max(away.score, home.score), low = Math.min(away.score, home.score);
  const score = away.score == null || home.score == null ? "" : ` ${top}–${low}`;
  const who = winner === away.id ? away.short : home.short;
  return { winner, answer: winner === "draw" ? `Drew${score}` : pens ? `${who} won on penalties` : `${who} won${score}` };
}

const fromMatch = (e) => {
  if (!isId(e.away.id) || !isId(e.home.id)) return []; // "To be decided"
  const soccer = e.sport === "soccer", sides = soccer ? [e.home, e.away] : [e.away, e.home];
  return [{
    matchId: null, title: soccer ? `${e.home.short} v ${e.away.short}` : `${e.away.short} at ${e.home.short}`, about: e.note,
    start: e.start, timeTbd: e.timeTbd, state: e.state, statusText: e.statusText, on: localDay(Date.parse(e.start), ESPN_ZONE), result: matchResult(e),
    choices: [...sides.map(team), ...(soccer ? [{ id: "draw", name: "Draw", short: "Draw", logo: null, color: null, record: null, score: null }] : [])],
  }];
};

const sideId = (s) => (s.players.length && s.players.every((p) => isId(p.id)) ? s.players.map((p) => p.id).sort().join("-") : null);
const fromTennis = (e) => e.detail.matches.flatMap((m) => {
  const ids = m.sides.map(sideId), won = m.sides.findIndex((s) => s.winner);
  if (ids.length !== 2 || !ids.every(Boolean)) return [];
  const result = m.state === "canceled" ? { off: "Cancelled" } : m.state === "postponed" ? { off: "Postponed", maybe: true }
    : m.state !== "final" ? null : m.ending === "Walkover" || won < 0 ? { off: m.ending === "Walkover" ? "Walkover" : "No result" }
      : { winner: ids[won], answer: `${m.sides[won].short} won${m.ending === "Retired" ? ", opponent retired" : ""}` };
  return [{
    matchId: m.id, title: `${m.sides[0].short} v ${m.sides[1].short}`, about: [e.name, m.round].filter(Boolean).join(", "),
    start: m.start, timeTbd: m.timeTbd, state: m.state, statusText: m.ending || m.statusText, on: e.detail.on, result,
    choices: m.sides.map((s, i) => ({ id: ids[i], name: s.name, short: s.short, logo: s.players[0].flag, color: null, record: s.seed ? `Seeded ${s.seed}` : null, score: s.sets.length ? s.sets.filter((x) => x.won).length : null })),
  }];
});

const fromGolf = (e) => {
  const { players, format } = e.detail;
  if (format !== "stroke" || !players.length) return [];
  const first = players.map((p) => p.teeTime).filter(Boolean).sort()[0];
  const winner = players.find((p) => p.winner);
  const result = e.state === "canceled" ? { off: "Cancelled" } : e.state === "postponed" ? { off: "Postponed", maybe: true }
    : e.state !== "final" ? null : winner ? { winner: winner.id, answer: `${winner.name} won${winner.score ? ` at ${winner.score.replace("-", "−")}` : ""}` } : { off: "No winner" };
  return [{
    matchId: null, title: e.name, about: "Who wins the tournament?", start: e.state === "scheduled" && first ? first : e.start, timeTbd: false,
    state: e.state, statusText: e.statusText, on: localDay(Date.parse(e.start), ESPN_ZONE), result,
    absent: players.filter((p) => p.status === "out" && !p.rounds.length && !p.thru).map((p) => p.id),
    choices: players.map((p) => ({ id: p.id, name: p.name, short: p.name, logo: p.players[0]?.flag || null, color: null, record: p.position, score: null })),
  }];
};

/** The games in an event that someone could pick, each with who could win it. */
export function gamesIn(event, now = Date.now()) {
  const list = event.kind === "tournament" ? fromTennis(event) : event.kind === "leaderboard" ? fromGolf(event) : fromMatch(event);
  return list.map((g) => ({
    key: [event.league, event.id, g.matchId].filter(Boolean).join(":"), sport: event.sport, league: event.league, leagueName: event.leagueName, eventId: event.id, ...g,
    open: g.state === "scheduled" && Date.parse(g.start) > now,
  }));
}

/** A day's or week's games to pick. With none asked for, the next day or week that has one still open. */
export async function readPickBoard(found, date = null, week = null) {
  const { sport } = found, asked = date || week;
  const games = (b) => b.events.flatMap((e) => gamesIn(e));
  const shown = (b, list) => ({ date: b.date, week: b.weekKey || null, weeks: b.weeks || [], next: b.next || null, nextName: b.nextName || null, games: list, fetchedAt: b.fetchedAt });
  let board = await readBoard(found, date, week), list = games(board);
  if (asked || list.some((g) => g.open)) return shown(board, list);
  if (sport.nav === "event") {
    const next = (await sport.module.readSeason(found)).next;
    if (!next) return shown(board, list);
    const { event } = await readEvent(found, next.id);
    // The last tournament stays below, so a pick on it can be seen settling.
    return shown(board, [...gamesIn(event), ...list]);
  }
  const later = sport.nav === "week"
    ? [board.weeks[board.weeks.findIndex((w) => w.key === board.weekKey) + 1]?.key].filter((k) => k && board.weekKey).map((k) => [null, k])
    : [1, 2, 3].map((n) => [compact(new Date(Date.parse(`${localDay(Date.now(), ESPN_ZONE)}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10)), null]);
  for (const [d, w] of later) {
    const b = await readBoard(found, d, w).catch(() => null), g = b ? games(b) : [];
    if (g.some((x) => x.open)) return shown(b, g);
  }
  return shown(board, list);
}

/** One game as ESPN has it now, or null when ESPN doesn't list it. Throws when ESPN doesn't answer. */
export async function findGame({ league, eventId, matchId = null, on = null }) {
  const found = findLeague(league);
  if (!found) return null;
  const pick = (events) => events.filter((e) => e.id === eventId).flatMap((e) => gamesIn(e)).find((g) => g.matchId === matchId) || null;
  if (on && found.sport.nav !== "event") {
    const hit = pick((await readBoard(found, compact(on))).events);
    if (hit) return hit;
  }
  return pick([(await readEvent(found, eventId, on ? compact(on) : null)).event]);
}

// ── A person's picks ────────────────────────────────────────────────────

/** Record or change a pick, or take it back with `choice: null`. Returns { error } or { pick }. */
export function setPick(picks, game, choice, makeId, now = Date.now()) {
  if (!game) return { error: "ESPN doesn't list that game." };
  if (!game.open) return { error: game.state === "postponed" ? "That game is postponed." : game.state === "canceled" ? "That game is cancelled." : "That game has started, so picks are closed." };
  const at = picks.findIndex((p) => p.key === game.key);
  if (choice == null) { if (at >= 0) picks.splice(at, 1); return { pick: null }; }
  const chosen = game.choices.find((c) => c.id === choice);
  if (!chosen) return { error: "That isn't one of the choices." };
  if (at < 0 && picks.length >= PICK_LIMIT) return { error: `You can keep up to ${PICK_LIMIT} picks.` };
  const stamp = new Date(now).toISOString(), had = picks[at];
  const pick = {
    id: had?.id || makeId(), key: game.key, sport: game.sport, league: game.league, leagueName: game.leagueName, eventId: game.eventId, matchId: game.matchId, on: game.on,
    title: game.title, about: game.about, start: game.start, choice, choiceName: chosen.short, logo: chosen.logo,
    createdAt: had?.createdAt || stamp, updatedAt: stamp, result: "pending", why: null, answer: null, settledAt: null,
  };
  if (at >= 0) picks[at] = pick; else picks.push(pick);
  return { pick };
}

/** Write the game's result onto a pick. Returns whether anything changed. */
export function settle(pick, game, now = Date.now()) {
  const before = JSON.stringify(pick), r = game.result;
  if (game.state === "live" || game.state === "delayed" || game.state === "final") pick.begun = true;
  // A game moved to another day keeps its pick, which then closes at the new time.
  if (game.state === "scheduled") Object.assign(pick, { start: game.start, on: game.on, result: "pending", why: null });
  else if (r?.off) {
    Object.assign(pick, { result: "void", why: r.off });
    if (!r.maybe || now - Date.parse(pick.start) > 14 * DAY) pick.settledAt = new Date(now).toISOString();
  } else if (r) {
    const absent = game.absent?.includes(pick.choice);
    Object.assign(pick, { result: absent ? "void" : r.winner === pick.choice ? "won" : "lost", why: absent ? "Didn't play" : null, answer: r.answer, settledAt: new Date(now).toISOString() });
  }
  return JSON.stringify(pick) !== before;
}

/**
 * Settle whatever has started since the last look, across any number of
 * people's picks, asking ESPN once per game. A game ESPN can't be asked about
 * stays as it was.
 */
export async function settleAll(lists, now = Date.now()) {
  const waiting = new Map();
  for (const p of lists.flat()) {
    if (p.settledAt || (Date.parse(p.start) > now && p.result === "pending")) continue;
    if (!waiting.has(p.key)) waiting.set(p.key, []);
    waiting.get(p.key).push(p);
  }
  const queue = [...waiting.values()].sort((a, b) => b[0].start.localeCompare(a[0].start)).slice(0, 80);
  let changed = false, unanswered = 0;
  const work = async () => {
    for (let same = queue.shift(); same; same = queue.shift()) {
      let game = null;
      try { game = await findGame(same[0]); } catch { unanswered++; }
      for (const p of same) {
        if (game) changed = settle(p, game, now) || changed;
        else if (now - Date.parse(p.start) > 21 * DAY) { Object.assign(p, { result: "void", why: "No result from ESPN", settledAt: new Date(now).toISOString() }); changed = true; }
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, work));
  return { changed, unanswered };
}

const tally = (picks) => {
  const of = (r) => picks.filter((p) => p.result === r).length;
  const won = of("won"), lost = of("lost");
  return { won, lost, off: of("void"), waiting: of("pending"), rate: won + lost ? Math.round((won / (won + lost)) * 100) : null };
};

/** Right and wrong overall and sport by sport. Games that were off count as neither. */
export function recordOf(picks) {
  const sports = [...new Set(picks.map((p) => p.sport))];
  return { ...tally(picks), sports: sports.map((sport) => ({ sport, ...tally(picks.filter((p) => p.sport === sport)) })).sort((a, b) => b.won + b.lost - a.won - a.lost) };
}

// ── Groups ──────────────────────────────────────────────────────────────

/** The Monday a week starts on, by the US Eastern day ESPN files games under. */
export function weekStart(ms) {
  const day = Date.parse(`${localDay(ms, ESPN_ZONE)}T12:00:00Z`);
  return new Date(day - ((new Date(day).getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
}

const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // none that look alike
export const inviteCode = () => Array.from({ length: 10 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
export const cleanCode = (v) => String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);

/** Only games that began after the group did count, so nobody starts ahead. */
const inGroup = (group, picks) => picks.filter((p) => (!group.sport || p.sport === group.sport) && p.start >= group.createdAt);

/** The table: most right first, then fewest wrong. Equal records share a place. */
export function groupTable(group, picksOf, nameOf, now = Date.now()) {
  const monday = weekStart(now);
  const rows = group.members.map((m) => {
    const picks = inGroup(group, picksOf(m.userId));
    return { userId: m.userId, name: nameOf(m), ...tally(picks), week: tally(picks.filter((p) => weekStart(Date.parse(p.start)) === monday)) };
  }).sort((a, b) => b.won - a.won || a.lost - b.lost || a.name.localeCompare(b.name));
  return rows.map((r) => ({ ...r, place: rows.findIndex((x) => x.won === r.won && x.lost === r.lost) + 1, tied: rows.filter((x) => x.won === r.won && x.lost === r.lost).length > 1 }));
}

/**
 * Who picked what, once ESPN says the game is under way. The start time alone
 * isn't enough: a start that slips reopens the game, and by then everyone would
 * have seen everyone's pick.
 */
export function groupPicks(group, picksOf, nameOf) {
  const games = new Map();
  for (const m of group.members) {
    for (const p of inGroup(group, picksOf(m.userId))) {
      if (!p.begun && !p.settledAt) continue;
      if (!games.has(p.key)) games.set(p.key, { key: p.key, sport: p.sport, league: p.league, title: p.title, about: p.about, start: p.start, answer: p.answer, why: p.why, picks: [] });
      games.get(p.key).picks.push({ name: nameOf(m), choiceName: p.choiceName, logo: p.logo, result: p.result });
    }
  }
  return [...games.values()].sort((a, b) => b.start.localeCompare(a.start)).slice(0, 30);
}

/** Pick'em takes no stakes in any form, so a request carrying one is refused rather than quietly ignored. */
export const hasStake = (params) => Object.keys(params || {}).some((k) => /stake|wager|\bbet|odds|prize|payout|coins?$|amount|entryfee|buyin/i.test(k));
