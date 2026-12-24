// Football: the week's board, the ball on the field, drives and box scores.
// The NFL replies here are built by hand (see _note in each fixture).

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import registerSportsActions from "../domains/sports.js";
import { clearExternalFetchCache } from "../lib/external-fetch.js";
import { clearEspnCache } from "../lib/sports/espn-client.js";
import { ballSpot } from "../lib/sports/football.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";

__setPublicFetchTestTransport((url, init) => globalThis.fetch(url, init));
const fx = (name) => JSON.parse(readFileSync(new URL(`./fixtures/sports-espn/${name}.json`, import.meta.url), "utf8"));
const ACTIONS = new Map();
const call = (name, params) => ACTIONS.get(name)({ actor: { userId: "anon" } }, { id: null, data: {}, meta: {} }, params);
let urls = [];
const espn = (body) => { urls = []; globalThis.fetch = async (url) => { urls.push(String(url)); return { ok: true, status: 200, json: async () => body }; }; };

before(() => registerSportsActions((_d, name, fn) => ACTIONS.set(name, fn)));
beforeEach(() => { clearExternalFetchCache(); clearEspnCache(); });

const boardOf = async (raw, params = {}) => { espn(raw); const r = await call("sport-board", { league: "nfl", ...params }); assert.equal(r.ok, true, r.error); return r.result; };
const game = (b, id) => b.events.find((e) => e.id === id);

describe("the football board", () => {
  it("lists the season's weeks, which one this is, and who's off", async () => {
    const b = await boardOf(fx("nfl-board-week"));
    assert.equal(b.weekKey, "2026-2-15");
    assert.deepEqual(b.weeks.map((w) => w.key), ["2026-1-1", "2026-2-14", "2026-2-15", "2026-2-16", "2026-3-1"]);
    assert.deepEqual(b.weeks.at(-1), { key: "2026-3-1", label: "Wild Card", part: "Postseason", dates: "Jan 13-19" });
    assert.deepEqual(b.byes, ["Jets"]);
  });

  it("asks ESPN for the week it's given, and ignores anything that isn't one", async () => {
    await boardOf(fx("nfl-board-week"), { week: "2026-3-1" });
    assert.match(urls[0], /scoreboard\?dates=2026&seasontype=3&week=1$/);
    clearEspnCache(); clearExternalFetchCache();
    await boardOf(fx("nfl-board-week"), { week: "2026-3-1&x=/../" });
    assert.match(urls[0], /scoreboard$/);
  });

  it("college's playoff, which ESPN numbers 999, can be picked like any week", async () => {
    const raw = fx("nfl-board-week");
    raw.leagues[0].calendar.find((c) => c.label === "Postseason").entries = [{ label: "Bowls", value: "1", detail: "Dec 19-Jan 25" }, { label: "CFP", value: "999", detail: "Dec 19-Jan 25" }];
    assert.deepEqual((await boardOf(raw, { league: "ncaaf" })).weeks.slice(-2).map((w) => w.key), ["2026-3-1", "2026-3-999"]);
    clearEspnCache(); clearExternalFetchCache();
    await boardOf(raw, { league: "ncaaf", week: "2026-3-999" });
    assert.match(urls[0], /&seasontype=3&week=999$/);
    for (const week of ["2026-3-998", "2026-3-9999"]) {
      clearEspnCache(); clearExternalFetchCache();
      await boardOf(raw, { league: "ncaaf", week });
      assert.doesNotMatch(urls[0], /week=/, week);
    }
  });

  it("each week is kept apart, so one never shows another's games", async () => {
    await boardOf(fx("nfl-board-week"), { week: "2026-2-15" });
    assert.equal((await boardOf({ events: [] }, { week: "2026-2-16" })).events.length, 0);
  });

  it("a reply without a calendar still gives the games", async () => {
    const raw = fx("nfl-board-week"); delete raw.leagues; delete raw.season; delete raw.week;
    const b = await boardOf(raw);
    assert.deepEqual([b.weeks, b.weekKey, b.byes, b.events.length], [[], null, [], 3]);
  });

  it("a live game has the ball, the down, timeouts and the last play", async () => {
    const g = game(await boardOf(fx("nfl-board-week")), "401770001");
    assert.deepEqual(g.detail.away, [7, 3, 7, null]);
    assert.deepEqual(g.detail.situation, {
      possession: "away", down: "3rd & 4", toGo: 4, spotText: "KC 22", spot: { side: "home", yard: 22 }, redZone: false,
      timeouts: { away: 3, home: 2 }, lastPlay: "J.Cook left tackle to KC 22 for 6 yards.",
    });
    assert.deepEqual(g.detail.leaders.map((l) => [l.kind, l.side, l.name]), [["passing", "away", "J. Allen"], ["rushing", "home", "I. Pacheco"], ["receiving", "home", "T. Kelce"]]);
  });

  it("halftime and a finished game have no ball on the field, and overtime gets a column", async () => {
    const raw = fx("nfl-board-week");
    Object.assign(raw.events[2].status.type, { name: "STATUS_HALFTIME", shortDetail: "Halftime" });
    const b = await boardOf(raw);
    assert.equal(game(b, "401770001").detail.situation, null);
    const f = game(b, "401770002");
    assert.equal(f.detail.situation, null);
    assert.deepEqual(f.detail.periods, ["1", "2", "3", "4", "OT"]);
    assert.equal(f.away.winner, true);
  });

  it("a kickoff has no down, rather than a made-up one", async () => {
    const raw = fx("nfl-board-week");
    raw.events[2].competitions[0].situation = { down: 0, distance: 10, possession: "12", lastPlay: { text: "Kickoff" } };
    const s = game(await boardOf(raw), "401770001").detail.situation;
    assert.deepEqual([s.possession, s.down, s.toGo, s.spot, s.timeouts], ["home", null, null, null, null]);
  });

  it("betting lines never leave the server", async () => {
    assert.doesNotMatch(JSON.stringify(await boardOf(fx("nfl-board-week"))), /(?<![\d.])3\.5(?!\d)|odds/i);
  });
});

describe("where the ball is", () => {
  const event = { away: { abbrev: "BUF" }, home: { abbrev: "KC" } };
  it("reads a side's yard line and midfield, and refuses what it can't place", () => {
    assert.deepEqual(ballSpot("BUF 32", event), { side: "away", yard: 32 });
    assert.deepEqual(ballSpot("50", event), { side: null, yard: 50 });
    for (const t of ["NYJ 20", "32", "KC 72", "", null]) assert.equal(ballSpot(t, event), null, String(t));
  });
  it("reads the shorter letters ESPN's plays use for a few college teams, when they can only mean one side", () => {
    const of = (away, home) => ({ away: { abbrev: away }, home: { abbrev: home } });
    assert.deepEqual(ballSpot("BUF 32", of("CMU", "BUFF")), { side: "home", yard: 32 });
    assert.deepEqual(ballSpot("AF 8", of("UTEP", "AFA")), { side: "home", yard: 8 });
    // Could be either, so it's neither.
    assert.equal(ballSpot("MI 20", of("MIA", "MICH")), null);
    assert.equal(ballSpot("M 20", of("MIA", "OSU")), null);
  });
});

describe("the football game page", () => {
  const page = async (raw = fx("nfl-summary-live")) => { espn(raw); const r = await call("sport-event", { league: "nfl", eventId: "401770001" }); assert.equal(r.ok, true, r.error); return r.result; };

  it("has drives by team, scoring plays, team stats and a table per kind of player line", async () => {
    const p = await page();
    assert.deepEqual(p.drives.map((d) => [d.side, d.result, d.scored]), [["away", "Touchdown", true], ["home", "Punt", false], ["away", null, false]]);
    assert.equal(p.drives[0].plays[1].down, "2nd & 7 at KC 12");
    assert.deepEqual(p.scoring.map((s) => [s.side, s.kind, s.away, s.home]), [["away", "Touchdown", 7, 0], ["home", "Field Goal", 7, 3]]);
    assert.deepEqual(p.teamStats[0], { label: "First downs", away: "16", home: "15" });
    // Nobody fumbled, so there's no fumbles table.
    assert.deepEqual(p.box.away.map((t) => t.name), ["Passing", "Rushing"]);
    assert.equal(p.box.home[0].table.players[0].name, "Patrick Mahomes");
    assert.equal(p.attendance, 73426);
    assert.doesNotMatch(JSON.stringify(p), /(?<![\d.])3\.5(?!\d)|odds|pickcenter/i);
  });

  it("works out the situation from the last play when ESPN leaves it off this page", async () => {
    const s = (await page()).event.detail.situation;
    assert.deepEqual([s.possession, s.down, s.spot, s.timeouts], ["away", "3rd & 4", { side: "home", yard: 22 }, null]);
  });

  it("the drive in progress isn't listed twice once ESPN also files it as finished", async () => {
    const raw = fx("nfl-summary-live");
    raw.drives.previous.push(raw.drives.current);
    assert.equal((await page(raw)).drives.length, 3);
  });

  it("a game that hasn't started opens with nothing invented", async () => {
    const raw = fx("nfl-summary-live");
    Object.assign(raw.header.competitions[0].status, { period: 0, type: { name: "STATUS_SCHEDULED", state: "pre" } });
    for (const k of ["drives", "scoringPlays", "boxscore"]) delete raw[k];
    const p = await page(raw);
    assert.deepEqual([p.drives, p.scoring, p.teamStats, p.box, p.event.detail.situation], [[], [], [], { away: null, home: null }, null]);
  });
});
