// Tennis and golf: sports with players and tournaments instead of two teams.
// Recorded from ESPN and trimmed.

import { describe, it, before, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import registerSportsActions from "../domains/sports.js";
import { clearExternalFetchCache } from "../lib/external-fetch.js";
import { clearEspnCache } from "../lib/sports/espn-client.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";

__setPublicFetchTestTransport((url, init) => globalThis.fetch(url, init));
const fx = (name) => JSON.parse(readFileSync(new URL(`./fixtures/sports-espn/${name}.json`, import.meta.url), "utf8"));
const ACTIONS = new Map();
const me = { actor: { userId: "user_a" }, userId: "user_a" };
let urls = [];
const espn = (...routes) => {
  urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    const hit = routes.find(([re]) => re.test(String(url)));
    if (!hit || hit[1] instanceof Error) throw hit?.[1] || new Error(`no reply for ${url}`);
    return { ok: true, status: 200, json: async () => hit[1] };
  };
};
const run = (name, params = {}, ctx = { actor: { userId: "anon" } }) => ACTIONS.get(name)(ctx, { id: null, data: {}, meta: {} }, params);
const ok = async (...a) => { const r = await run(...a); assert.equal(r.ok, true, r.error); return r.result; };
const at = (iso) => mock.timers.enable({ apis: ["Date"], now: Date.parse(iso) });

before(() => registerSportsActions((_d, name, fn) => ACTIONS.set(name, fn)));
beforeEach(() => {
  clearExternalFetchCache(); clearEspnCache();
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});
afterEach(() => mock.timers.reset());

const match = (e, id) => e.detail.matches.find((m) => m.sides.some((s) => s.players.some((p) => p.id === id)));

describe("tennis", () => {
  const wimbledon = [/tennis\/atp\/scoreboard\?dates=20260712/, fx("tennis-final-day")];

  it("shows the day's matches set by set, with tie-breaks, seeds and flags", async () => {
    espn(wimbledon);
    const b = await ok("sport-board", { league: "atp", date: "20260712" });
    const slam = b.events.find((e) => e.name === "Wimbledon");
    assert.deepEqual([b.date, slam.kind, slam.detail.major, slam.away, slam.home], ["2026-07-12", "tournament", true, null, null]);
    const f = match(slam, "3623");
    assert.deepEqual([f.round, f.court, f.state, f.bestOf], ["Final", "Centre Court", "final", 5]);
    const sinner = f.sides.find((s) => s.winner);
    assert.deepEqual([sinner.name, sinner.seed, sinner.players[0].country], ["Jannik Sinner", 1, "Italy"]);
    assert.deepEqual(sinner.sets, [{ games: 6, tiebreak: 7, won: false }, { games: 7, tiebreak: 7, won: true }, { games: 6, tiebreak: null, won: true }, { games: 6, tiebreak: null, won: true }]);
  });

  it("keeps the men's tour to men's matches at a tournament both tours play", async () => {
    espn([/tennis\/(atp|wta)\/scoreboard/, fx("tennis-major")]);
    const draws = async (league) => [...new Set((await ok("sport-event", { league, eventId: "188-2026", date: "2026-07-05" })).event.detail.matches.map((m) => m.draw))].filter((d) => d !== "mixed-doubles").sort();
    assert.ok((await draws("atp")).every((d) => d.startsWith("mens-")));
    assert.ok((await draws("wta")).every((d) => d.startsWith("womens-")));
  });

  it("a retirement keeps the sets played and says so; a walkover has no score", async () => {
    const raw = fx("tennis-major");
    espn([/scoreboard/, raw]);
    const league = raw.events[0].groupings.some((g) => /^womens/.test(g.grouping.slug) && g.competitions.some((c) => c.status.type.name === "STATUS_WALKOVER")) ? "wta" : "atp";
    const page = await ok("sport-event", { league: "atp", eventId: "188-2026", date: "2026-07-05" });
    const retired = page.event.detail.matches.find((m) => m.ending === "Retired");
    assert.ok(retired.sides[0].sets.length > 0);
    assert.equal(retired.state, "final");
    const over = (await ok("sport-event", { league, eventId: "188-2026", date: "2026-07-05" })).event.detail.matches.find((m) => m.ending === "Walkover");
    if (over) assert.deepEqual(over.sides.map((s) => s.sets.length), [0, 0]);
  });

  it("a tournament page goes from the final back to qualifying, and names the champion", async () => {
    espn([/scoreboard/, fx("tennis-major")]);
    const { event } = await ok("sport-event", { league: "atp", eventId: "188-2026", date: "2026-07-05" });
    const rounds = event.detail.rounds["mens-singles"];
    assert.equal(rounds[0], "Final");
    assert.match(rounds.at(-1), /^Qualifying/);
    assert.deepEqual(event.detail.champions["mens-singles"].name, "Jannik Sinner");
  });

  it("with nothing on, shows the last day played and when play starts again", async () => {
    at("2026-12-23T12:00:00Z");
    espn([/dates=20270/, fx("tennis-next-year")], [/tennis\/atp\/scoreboard$/, fx("tennis-now")]);
    const b = await ok("sport-board", { league: "atp" });
    assert.deepEqual([b.date, b.next?.slice(0, 10)], ["2026-12-13", "2027-01-03"]);
    assert.ok(b.events[0].detail.matches.length > 0);
  });

  it("ranks the tour, with movement", async () => {
    espn([/atp\/rankings/, fx("tennis-rankings")]);
    const r = await ok("sport-ranking", { league: "atp" });
    assert.deepEqual([r.rows[0].rank, r.rows[0].name, r.rows[0].country, r.rows[0].cells], [1, "Alexander Zverev", "Germany", ["10,350"]]);
    assert.ok(r.rows.every((x) => Number.isInteger(x.moved)));
  });

  it("a player's page has their ranking, and their matches newest first", async () => {
    at("2026-07-13T12:00:00Z");
    espn([/athletes\/3623$/, fx("tennis-player")], [/rankings/, fx("tennis-rankings")], [/scoreboard/, fx("tennis-final-day")]);
    const p = await ok("sport-player", { league: "atp", athleteId: "3623" });
    assert.deepEqual([p.player.name, p.player.country, p.player.born], ["Jannik Sinner", "Italy", "2001-08-16"]);
    assert.equal(p.season.stats[0].name, "World ranking");
    assert.equal(p.matches[0].tournament, "Wimbledon");
    assert.equal(p.matches[0].match.round, "Final");
    assert.equal(new Set(p.matches.map((m) => m.match.id)).size, p.matches.length);
    assert.deepEqual(p.missing, []);
  });
});

describe("golf", () => {
  const masters = [/golf\/leaderboard\?league=pga&event=401811941/, fx("golf-leaderboard")];

  it("ranks the field with ties, each round and the score to par", async () => {
    espn(masters, [/pga\/scoreboard\?dates=20260409/, fx("golf-cards")]);
    const { event, cards } = await ok("sport-event", { league: "pga", eventId: "401811941" });
    assert.deepEqual([event.kind, event.name, event.detail.major, event.detail.defending], ["leaderboard", "Masters Tournament", true, "Rory McIlroy"]);
    const [first, second, third] = event.detail.players;
    assert.deepEqual([first.name, first.position, first.score, first.rounds, first.winner], ["Rory McIlroy", "1", "-12", [67, 65, 73, 71], true]);
    assert.equal(second.winner, false);
    assert.equal(third.position, "T3");
    assert.deepEqual([event.detail.courses[0].name, event.detail.courses[0].par, event.detail.courses[0].holes.length], ["Augusta National Golf Club", 72, 18]);
    const card = cards["3470"][0];
    assert.deepEqual([card.round, card.strokes.length, card.strokes.reduce((a, b) => a + b, 0), card.toPar[1]], [1, 18, 67, -1]);
  });

  it("a player who missed the cut has no weekend rounds, not rounds of 0", async () => {
    espn(masters);
    const { event, missing } = await ok("sport-event", { league: "pga", eventId: "401811941" });
    const out = event.detail.players.filter((p) => p.status === "cut");
    assert.equal(out.length, 2);
    assert.ok(out.every((p) => p.rounds.length === 2 && p.rounds.every((r) => r > 60) && p.position === null));
    assert.deepEqual(missing, ["scorecards"], "the leaderboard still shows when the scorecards don't load");
  });

  it("a playoff is told apart from the rounds", async () => {
    espn([/golf\/leaderboard/, fx("golf-playoff")], [/scoreboard/, { events: [] }]);
    const { event } = await ok("sport-event", { league: "pga", eventId: "401811931" });
    assert.deepEqual(event.detail.players.filter((p) => p.playoff).map((p) => p.name).sort(), ["Chris Gotterup", "Hideki Matsuyama"]);
    assert.ok(event.detail.players.every((p) => p.rounds.length <= 4));
  });

  it("pairs are named as pairs, each player on their own page", async () => {
    espn([/golf\/leaderboard/, fx("golf-teams")], [/scoreboard/, { events: [] }]);
    const { event } = await ok("sport-event", { league: "pga", eventId: "401811943" });
    assert.ok(event.detail.players.every((p) => p.players.length === 2 && p.players.every((x) => x.id && x.name)));
  });

  it("a team match-play cup says so, with no made-up leaderboard", async () => {
    espn([/golf\/leaderboard/, fx("golf-match-play")]);
    const { event } = await ok("sport-event", { league: "pga", eventId: "401824815" });
    assert.deepEqual([event.detail.format, event.detail.players], ["match", []]);
  });

  it("lists the season, and next year's once this one is over", async () => {
    at("2026-12-23T12:00:00Z");
    espn([/dates=2027/, fx("golf-season-next")], [/pga\/scoreboard$/, fx("golf-season")]);
    const s = await ok("sport-season", { league: "pga" });
    assert.equal(s.next.name, "The American Express");
    assert.deepEqual([...new Set(s.events.map((e) => e.start.slice(0, 4)))].sort(), ["2026", "2027"]);
  });

  it("a player's page has their season with ranks and their last tournaments", async () => {
    espn([/overview$/, fx("golf-player-overview")], [/athletes\/9478$/, fx("golf-player")]);
    const p = await ok("sport-player", { league: "pga", athleteId: "9478" });
    assert.deepEqual([p.player.name, p.player.country], ["Scottie Scheffler", "USA"]);
    assert.ok(p.season.stats.some((s) => s.name === "Scoring average per round" && s.rank === "1st"));
    assert.deepEqual([p.tournaments[0].name, p.tournaments[0].position, p.tournaments[0].score, p.tournaments[0].rounds], ["Hero World Challenge", "1", "-22", [67, 67, 68, 64]]);
    assert.equal(p.career[0].id, "competitions");
  });

  it("leaves out a ranked stat that ESPN sends no number for", async () => {
    const raw = fx("golf-player-overview");
    // Only so many stats are shown, so keep the two that matter here.
    raw.seasonRankings.categories = raw.seasonRankings.categories.filter((c) => /^(greensHit|sandSaves)$/.test(c.name));
    espn([/overview$/, raw], [/athletes\/9478$/, fx("golf-player")]);
    const names = (await ok("sport-player", { league: "pga", athleteId: "9478" })).season.stats.map((x) => x.name);
    assert.ok(names.includes("Greens Hit") && !names.includes("Sand save %"), names.join());
  });

  it("puts a golfer's tournaments newest first, whichever tour they were on", async () => {
    const raw = fx("golf-player-overview");
    raw.recentTournaments = [...raw.recentTournaments].flatMap((t) => t.eventsStats.map((e) => ({ eventsStats: [e] }))).reverse();
    espn([/overview$/, raw], [/athletes\/9478$/, fx("golf-player")]);
    const p = await ok("sport-player", { league: "pga", athleteId: "9478" });
    assert.deepEqual(p.tournaments.map((t) => t.name), ["Hero World Challenge", "TOUR Championship", "BMW Championship"]);
  });

  it("orders the season by points", async () => {
    espn([/byathlete/, fx("golf-leaders")]);
    const r = await ok("sport-ranking", { league: "pga" });
    assert.deepEqual([r.rows[0].rank, r.rows[0].name], [1, "Scottie Scheffler"]);
    assert.equal(r.columns.length, r.rows[0].cells.length);
  });
});

describe("following a player", () => {
  it("finds players by name, only on the tours here", async () => {
    espn([/search/, fx("golf-search")], [/./, new Error("down")]);
    const r = await ok("espn-teams", { q: "scheffler" });
    assert.deepEqual(r.teams.map((t) => [t.kind, t.name, t.league]), [["player", "Scottie Scheffler", "pga"]]);
    assert.match(urls.find((u) => /search/.test(u)), /query=scheffler/);
  });

  it("follows one, and Today shows only their match", async () => {
    at("2026-07-12T18:00:00Z");
    espn([/athletes\/3623$/, fx("tennis-player")], [/rankings/, fx("tennis-rankings")], [/scoreboard/, fx("tennis-final-day")]);
    const f = await ok("team-follow", { league: "atp", teamId: "3623", following: true }, me);
    assert.equal(f.name, "Jannik Sinner");
    assert.equal((await ok("team-list", {}, me)).teams[0].kind, "player");
    const t = await ok("today", { tz: "America/New_York" }, me);
    assert.equal(t.events.length, 1);
    assert.deepEqual(t.events[0].detail.matches.map((m) => m.round), ["Final"]);
  });

  it("shows a followed golfer's place on the leaderboard", async () => {
    at("2026-04-11T18:00:00Z");
    espn([/athletes\/9478$/, fx("golf-player")], [/golf\/leaderboard/, fx("golf-leaderboard")]);
    await ok("team-follow", { league: "pga", teamId: "9478", following: true }, me);
    const t = await ok("today", { tz: "Europe/London" }, me);
    assert.deepEqual(t.events[0].detail.players.map((p) => p.name), ["Scottie Scheffler"]);
  });
});

describe("what's never sent or guessed", () => {
  it("odd ids and dates are refused, and ESPN being down is said", async () => {
    espn([/./, new Error("down")]);
    assert.equal((await run("sport-event", { league: "atp", eventId: "../188" })).ok, false);
    assert.equal((await run("sport-season", { league: "nba" })).ok, false);
    assert.equal((await run("sport-ranking", { league: "nba" })).ok, false);
    for (const [n, p] of [["sport-board", { league: "atp" }], ["sport-board", { league: "pga" }], ["sport-event", { league: "pga", eventId: "1" }], ["sport-ranking", { league: "wta" }]]) {
      assert.equal((await run(n, p)).reason, "source_down", n);
    }
  });
});
