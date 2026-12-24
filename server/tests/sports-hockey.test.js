// Hockey: goals by period, shots, goalies, goals with their assists, penalties and the shootout.
// Recorded from ESPN and trimmed. No NHL game was on, so "live" is a real game with its clock wound back.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import registerSportsActions from "../domains/sports.js";
import { clearExternalFetchCache } from "../lib/external-fetch.js";
import { clearEspnCache } from "../lib/sports/espn-client.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";

__setPublicFetchTestTransport((url, init) => globalThis.fetch(url, init));
const fx = (name) => JSON.parse(readFileSync(new URL(`./fixtures/sports-espn/${name}.json`, import.meta.url), "utf8"));
const ACTIONS = new Map();
const call = async (name, params, body) => {
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => body });
  const r = await ACTIONS.get(name)({ actor: { userId: "anon" } }, { id: null, data: {}, meta: {} }, { league: "nhl", ...params });
  assert.equal(r.ok, true, r.error);
  return r.result;
};
const boardOf = (raw) => call("sport-board", {}, raw);
const pageOf = (raw) => call("sport-event", { eventId: "401892989" }, raw);

before(() => registerSportsActions((_d, name, fn) => ACTIONS.set(name, fn)));
beforeEach(() => { clearExternalFetchCache(); clearEspnCache(); });

describe("the hockey board", () => {
  it("has a column for overtime and one for the shootout, and shots for both sides", async () => {
    const [reg, ot, so] = (await boardOf(fx("nhl-board-final"))).events;
    assert.deepEqual(reg.detail.periods, ["1", "2", "3"]);
    assert.deepEqual(ot.detail.periods, ["1", "2", "3", "OT"]);
    assert.deepEqual(so.detail.periods, ["1", "2", "3", "OT", "SO"]);
    assert.deepEqual([so.detail.away, so.detail.home], [[1, 1, 0, 0, 1], [0, 1, 1, 0, 0]]);
    // ESPN's box score says 39 and 31. The board has no shots, so they're the other side's saves plus this side's goals.
    assert.deepEqual(so.detail.shots, { away: 39, home: 31 });
    assert.deepEqual(so.detail.goalies, { away: { name: "S. Skinner", line: "29 saves, .935", role: "won" }, home: { name: "J. Saros", line: "37 saves, .949", role: "lost" } });
  });

  it("a playoff game's second overtime is never called a shootout", async () => {
    const [e] = (await boardOf(fx("nhl-board-playoff-2ot"))).events;
    assert.deepEqual(e.detail.periods, ["1", "2", "3", "OT", "2OT"]);
  });

  it("before the game it names the goalies expected to start, and season totals don't pass for this game's", async () => {
    const [e] = (await boardOf(fx("nhl-board-pre"))).events;
    assert.equal(e.detail.goalies.home.name, "J. Markstrom");
    assert.equal(e.detail.goalies.home.role, "expected");
    assert.equal(e.detail.goalies.home.line, null);
    assert.equal(e.detail.shots, null);
    assert.deepEqual(e.detail.home, [null, null, null]);
  });

  it("a live game has shots so far and leaves out who's in goal, which ESPN doesn't say", async () => {
    const raw = fx("nhl-board-final");
    const e = raw.events[0];
    e.status = { period: 2, displayClock: "8:12", type: { name: "STATUS_IN_PROGRESS", state: "in", shortDetail: "8:12 - 2nd" } };
    const live = (await boardOf(raw)).events[0];
    assert.equal(live.state, "live");
    assert.ok(live.detail.shots.away > 0 && live.detail.shots.home > 0);
    assert.equal(live.detail.goalies, null);
  });

  it("a postponed game has no score, shots or goalies", async () => {
    const [e] = (await boardOf(fx("nhl-board-postponed"))).events;
    assert.deepEqual([e.state, e.home.score, e.detail.shots, e.detail.goalies], ["postponed", null, null, null]);
  });
});

describe("the hockey game page", () => {
  it("lists goals with the scorer, assists, how it was scored and the score after", async () => {
    const p = await pageOf(fx("nhl-summary-shootout"));
    assert.equal(p.goals.length, 4);
    const [first, , unassisted] = p.goals;
    assert.deepEqual([first.period, first.clock, first.side, first.how, first.away, first.home], ["1", "3:55", "away", "Power play", 1, 0]);
    assert.deepEqual(first.scorer, { id: "3899952", name: "Kyle Connor", total: 27 });
    assert.deepEqual(first.assists.map((a) => [a.name, a.total]), [["Josh Morrissey", 13], ["Mark Scheifele", 30]]);
    assert.deepEqual([unassisted.scorer.name, unassisted.assists, unassisted.how], ["Ryan O'Reilly", [], null]);
  });

  it("keeps the shootout apart from the goals, attempt by attempt", async () => {
    const p = await pageOf(fx("nhl-summary-shootout"));
    assert.deepEqual(p.shootout.map((a) => [a.side, a.name, a.scored]), [
      ["home", "Ryan O'Reilly", false], ["away", "Mark Scheifele", true], ["home", "Filip Forsberg", false], ["away", "Kyle Connor", false], ["home", "Steven Stamkos", false],
    ]);
    assert.ok(p.goals.every((g) => g.period !== "SO"));
  });

  it("lists penalties with who, what, how long and on whom", async () => {
    const p = await pageOf(fx("nhl-summary-shootout"));
    assert.deepEqual({ ...p.penalties[0], id: undefined }, { id: undefined, period: "1", clock: "3:08", side: "home", name: "Adam Edstrom", call: "High-sticking", on: "Mark Scheifele", minutes: 2, kind: "Minor" });
  });

  it("compares the teams, and has skaters and goalies in the order fans read them", async () => {
    const p = await pageOf(fx("nhl-summary-shootout"));
    assert.deepEqual(p.teamStats[0], { label: "Shots on goal", away: "39", home: "31" });
    assert.match(p.teamStats.find((s) => s.label === "Power plays").away, /^\d+ of \d+$/);
    assert.deepEqual(p.box.away.map((t) => t.name), ["Forwards", "Defense", "Goalies"]);
    assert.deepEqual(p.box.away[0].table.columns.slice(0, 4), ["G", "A", "+/-", "SOG"]);
    // ESPN's own "SOG" column is shootout goals. Shots on goal are in "S".
    const row = (name) => { const { columns, players } = p.box.away[0].table; const s = players.find((x) => x.name === name).stats; return Object.fromEntries(columns.map((c, i) => [c, s[i]])); };
    assert.ok(Number(row("Kyle Connor").SOG) >= 1, "a player who scored had a shot");
    // No faceoffs taken isn't 0% of them won.
    assert.deepEqual([row("Kyle Connor")["FO%"], row("Morgan Barron")["FO%"]], ["", "63.6"]);
    const goalie = p.box.away[2].table;
    assert.deepEqual([goalie.columns[0], goalie.columns[2], goalie.players[0].name, goalie.players[0].stats[0]], ["SV", "SV%", "Stuart Skinner", "29"]);
    assert.deepEqual(p.stars.map((s) => s.side).length, 3);
  });

  it("play by play carries goals, shots and penalties, and no betting lines", async () => {
    const raw = fx("nhl-summary-shootout");
    raw.pickcenter = [{ details: "NSH -1.5", spread: -1.5 }];
    const p = await pageOf(raw);
    assert.deepEqual(new Set(p.plays.map((x) => x.kind)), new Set(["goal", "shot", "penalty", "other"]));
    // In the shootout ESPN counts from 0 again, which would read as the game's score.
    assert.deepEqual(p.plays.filter((x) => x.period === "SO" && x.kind === "goal").map((x) => [x.away, x.home]), [[null, null]]);
    assert.doesNotMatch(JSON.stringify(p), /-1\.5|pickcenter|odds/i);
  });

  it("a game that hasn't started opens with nothing invented", async () => {
    const raw = fx("nhl-summary-shootout");
    Object.assign(raw.header.competitions[0].status, { period: 0, type: { name: "STATUS_SCHEDULED", state: "pre" }, featuredAthletes: undefined });
    delete raw.plays; delete raw.boxscore;
    const p = await pageOf(raw);
    assert.deepEqual([p.goals, p.shootout, p.penalties, p.plays, p.stars, p.teamStats, p.box], [[], [], [], [], [], [], { away: null, home: null }]);
  });
});
