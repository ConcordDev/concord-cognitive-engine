// Pick'em on real games: what can be picked, when it closes, how ESPN's result settles it, and groups.

import { describe, it, before, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import registerSportsActions from "../domains/sports.js";
import { clearExternalFetchCache } from "../lib/external-fetch.js";
import { clearEspnCache } from "../lib/sports/espn-client.js";
import { gamesIn, groupTable, settle, weekStart } from "../lib/sports/pickem.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";

__setPublicFetchTestTransport((url, init) => globalThis.fetch(url, init));
const fx = (name) => JSON.parse(readFileSync(new URL(`./fixtures/sports-espn/${name}.json`, import.meta.url), "utf8"));
const ACTIONS = new Map(), GUEST = new Set();
const as = (userId) => ({ actor: { userId }, userId });
const ann = as("ann"), bo = as("bo"), cy = as("cy");
const run = (name, params = {}, ctx = ann) => ACTIONS.get(name)(ctx, { id: null, data: {}, meta: {} }, params);
const ok = async (...a) => { const r = await run(...a); assert.equal(r.ok, true, r.error); return r.result; };
const at = (iso) => { mock.timers.reset(); mock.timers.enable({ apis: ["Date"], now: Date.parse(iso) }); clearEspnCache(); clearExternalFetchCache(); };

// One soccer day whose games this file moves along: before, during and after.
let games, down;
const side = (id, name, homeAway, score) => ({ homeAway, score: String(score ?? 0), winner: false, team: { id, displayName: name, shortDisplayName: name, abbreviation: name.slice(0, 3).toUpperCase(), color: "112233" } });
const raw = (id, date, state, name, home, away) => ({
  id, date, name: "x", status: { type: { state, name, shortDetail: state === "post" ? "FT" : "" } },
  competitions: [{ date, status: { type: { state, name, shortDetail: state === "post" ? "FT" : "" } }, competitors: [side("1", "Reds", "home", home), side("2", "Blues", "away", away)], details: [] }],
});
const set = (id, { state = "pre", name = "STATUS_SCHEDULED", home = 0, away = 0, date = "2026-12-26T15:00Z" } = {}) => { games.set(id, raw(id, date, state, name, home, away)); clearEspnCache(); clearExternalFetchCache(); };
const final = (id, home, away) => set(id, { state: "post", name: "STATUS_FULL_TIME", home, away });

before(() => registerSportsActions((_d, name, fn, opts) => { ACTIONS.set(name, fn); if (opts?.guestRead) GUEST.add(name); }));
beforeEach(() => {
  games = new Map(); down = false;
  globalThis._concordSTATE = { dtus: new Map(), db: { prepare: () => ({ get: (id) => ({ ann: { username: "ann" }, bo: { username: "bo" }, cy: { username: "cy" } })[id] }) } };
  globalThis._concordSaveStateDebounced = () => {};
  globalThis.fetch = async (url) => {
    if (down) throw new Error("down");
    const day = /dates=(\d{4})(\d\d)(\d\d)/.exec(String(url));
    if (!/scoreboard/.test(String(url))) throw new Error(`no reply for ${url}`);
    const events = [...games.values()].filter((g) => !day || g.date.startsWith(`${day[1]}-${day[2]}-${day[3]}`));
    return { ok: true, status: 200, json: async () => ({ events, day: { date: "2026-12-26" } }) };
  };
  at("2026-12-26T12:00:00Z");
  set("100");
});
afterEach(() => mock.timers.reset());
const pick = (choice, ctx = ann, eventId = "100") => run("pickem-pick", { league: "eng.1", eventId, on: "2026-12-26", choice }, ctx);

describe("picking", () => {
  it("lists real games with who could win, a draw included in soccer, and nobody's picks", async () => {
    const b = await ok("pickem-board", { league: "eng.1" }, as("anon"));
    assert.deepEqual(b.games[0].choices.map((c) => c.name), ["Reds", "Blues", "Draw"]);
    assert.equal(b.games[0].open, true);
    assert.deepEqual([...GUEST].filter((n) => n.startsWith("pickem")), ["pickem-board"]);
  });

  it("saves a pick, changes it and takes it back", async () => {
    assert.equal((await pick("1")).result.pick.choiceName, "Reds");
    await pick("draw");
    assert.deepEqual((await ok("pickem-mine")).picks.map((p) => p.choice), ["draw"]);
    await pick(null);
    assert.deepEqual((await ok("pickem-mine")).picks, []);
  });

  it("closes at the start time by the server's clock, whatever ESPN's status still says", async () => {
    at("2026-12-26T14:59:59Z");
    assert.equal((await pick("1")).ok, true);
    at("2026-12-26T15:00:00Z");
    const late = await pick("2");
    assert.deepEqual([late.ok, late.error], [false, "That game has started, so picks are closed."]);
    assert.equal((await pick(null)).ok, false, "a pick can't be taken back once it has started");
    assert.equal((await ok("pickem-mine")).picks[0].choice, "1");
  });

  it("refuses anything that isn't a choice, a game or a signed-in person", async () => {
    assert.equal((await pick("3")).error, "That isn't one of the choices.");
    assert.equal((await run("pickem-pick", { league: "eng.1", eventId: "../1", choice: "1" })).ok, false);
    assert.equal((await run("pickem-pick", { league: "nope", eventId: "1", choice: "1" })).ok, false);
    for (const name of ["pickem-pick", "pickem-mine", "pickem-groups", "pickem-group", "pickem-group-create", "pickem-group-join", "pickem-group-leave"]) {
      assert.equal((await run(name, { league: "eng.1", eventId: "100", choice: "1", name: "x" }, as("anon"))).ok, false, name);
    }
  });

  it("refuses a stake of any kind", async () => {
    for (const extra of [{ stake: 5 }, { wagerAmount: 1 }, { coins: 2 }, { odds: "2/1" }, { prize: "x" }]) {
      assert.match((await run("pickem-pick", { league: "eng.1", eventId: "100", choice: "1", ...extra })).error, /free/);
    }
    assert.match((await run("pickem-group-create", { name: "Pals", entryFee: 5 })).error, /free/);
  });
});

describe("settling", () => {
  const after = async (choice, change) => {
    at("2026-12-26T12:00:00Z"); set("100");
    globalThis._concordSTATE.sportsLens = undefined;
    await pick(choice);
    at("2026-12-26T18:00:00Z"); change();
    return (await ok("pickem-mine")).picks[0];
  };

  it("goes by the final score, and a draw is a result", async () => {
    const p = await after("1", () => final("100", 2, 1));
    assert.deepEqual([p.result, p.answer], ["won", "Reds won 2–1"]);
    assert.equal((await after("2", () => final("100", 2, 1))).result, "lost");
    assert.equal((await after("draw", () => final("100", 1, 1))).result, "won");
    assert.equal((await after("1", () => final("100", 1, 1))).answer, "Drew 1–1");
  });

  it("waits while the game is on, or while ESPN isn't answering", async () => {
    assert.equal((await after("1", () => set("100", { state: "in", name: "STATUS_FIRST_HALF", home: 3 }))).result, "pending");
    at("2026-12-26T12:00:00Z"); set("100"); await pick("1");
    at("2026-12-26T18:00:00Z"); down = true;
    const r = await ok("pickem-mine");
    assert.deepEqual([r.picks[0].result, r.unanswered], ["pending", 1]);
  });

  it("a cancelled game doesn't count, and a postponed one counts if it's played", async () => {
    const off = await after("1", () => set("100", { state: "post", name: "STATUS_CANCELED" }));
    assert.deepEqual([off.result, off.why], ["void", "Cancelled"]);
    assert.equal((await after("1", () => set("100", { state: "post", name: "STATUS_POSTPONED" }))).why, "Postponed");
    at("2026-12-26T20:00:00Z"); final("100", 1, 0);
    const played = await ok("pickem-mine");
    assert.equal(played.picks[0].result, "won");
    assert.deepEqual([played.record.won, played.record.lost, played.record.off, played.record.rate], [1, 0, 0, 100]);
  });

  it("a settled pick stays settled", async () => {
    await after("1", () => final("100", 2, 1));
    final("100", 0, 5);
    assert.equal((await ok("pickem-mine")).picks[0].result, "won");
  });

  it("keeps one record, sport by sport", async () => {
    const p = await after("1", () => final("100", 2, 1));
    globalThis._concordSTATE.sportsLens.picks.get("ann").push({ ...p, id: "x", key: "nba:1", sport: "basketball", result: "lost" }, { ...p, id: "y", key: "nba:2", sport: "basketball", result: "void" });
    const { record } = await ok("pickem-mine");
    assert.deepEqual([record.won, record.lost, record.off, record.rate], [1, 1, 1, 50]);
    assert.deepEqual(record.sports.map((s) => [s.sport, s.won, s.lost]).sort(), [["basketball", 0, 1], ["soccer", 1, 0]]);
  });
});

describe("each sport's own kind of result", () => {
  const event = (over) => ({ id: "9", kind: "match", sport: "soccer", league: "uefa.champions", leagueName: "CL", start: "2026-05-30T16:00:00Z", state: "final", statusText: "FT", note: null, detail: null,
    home: { id: "1", short: "Reds", score: 1, winner: false }, away: { id: "2", short: "Blues", score: 1, winner: false }, ...over });

  it("a shootout is a win, not a draw", () => {
    const [g] = gamesIn(event({ detail: { shootout: { away: 4, home: 3 } } }));
    assert.deepEqual(g.result, { winner: "2", answer: "Blues won on penalties" });
  });

  it("the second leg of a tie goes by that day's score, not by who went through", () => {
    const [g] = gamesIn(event({ home: { id: "1", short: "Reds", score: 2, winner: false }, away: { id: "2", short: "Blues", score: 1, winner: true }, detail: { aggregate: { away: 5, home: 4 } } }));
    assert.equal(g.result.winner, "1");
  });

  it("an NFL tie counts for nobody", () => {
    assert.deepEqual(gamesIn(event({ sport: "football" }))[0].result, { off: "Ended level" });
  });

  it("a game with a team still to be decided can't be picked", () => {
    assert.deepEqual(gamesIn(event({ home: { id: null, short: "TBD" } })), []);
  });

  it("tennis settles on the match winner, a retirement included; a walkover doesn't count", async () => {
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => fx("tennis-major") });
    const { event: slam } = await ok("sport-event", { league: "atp", eventId: "188-2026", date: "2026-07-05" });
    const list = gamesIn(slam);
    const retired = list.find((g) => g.statusText === "Retired");
    assert.ok(retired.choices.some((c) => c.id === retired.result.winner));
    assert.match(retired.result.answer, /opponent retired/);
    const m = slam.detail.matches.find((x) => x.ending === "Retired"), over = { ...slam, detail: { ...slam.detail, matches: [{ ...m, ending: "Walkover" }] } };
    assert.deepEqual(gamesIn(over)[0].result, { off: "Walkover" });
    const pair = list.find((g) => g.choices[0].id.includes("-"));
    if (pair) assert.equal(new Set(pair.choices.map((c) => c.id)).size, 2);
  });

  it("golf settles on the tournament winner, and a player who never teed off doesn't count", async () => {
    globalThis.fetch = async (u) => { if (!/leaderboard/.test(u)) throw new Error("no"); return { ok: true, status: 200, json: async () => fx("golf-leaderboard") }; };
    const { event: masters } = await ok("sport-event", { league: "pga", eventId: "401811941" });
    const [g] = gamesIn(masters);
    assert.deepEqual(g.result, { winner: "3470", answer: "Rory McIlroy won at −12" });
    const p = { choice: "77", start: g.start, result: "pending" };
    settle(p, { ...g, absent: ["77"] });
    assert.deepEqual([p.result, p.why], ["void", "Didn't play"]);
    const early = { ...masters, state: "scheduled", detail: { ...masters.detail, players: masters.detail.players.map((x, i) => ({ ...x, teeTime: `2027-04-08T1${i % 3 + 2}:00:00Z` })) } };
    const [open] = gamesIn(early, Date.parse("2027-04-08T11:59:00Z"));
    assert.deepEqual([open.open, open.start], [true, "2027-04-08T12:00:00Z"], "closes at the first tee time");
  });
});

describe("groups", () => {
  const start = async () => {
    const { group } = await ok("pickem-group-create", { name: "  Sunday   crew " });
    await ok("pickem-group-join", { code: group.code.toLowerCase() }, bo);
    return group;
  };

  it("starts with one person and grows by code", async () => {
    const g = await start();
    assert.deepEqual([g.name, g.code.length, g.owner], ["Sunday crew", 10, true]);
    const look = await ok("pickem-group-join", { code: g.code, look: true }, cy);
    assert.deepEqual([look.group.name, look.group.members, look.member], ["Sunday crew", 2, false]);
    assert.equal((await run("pickem-group", { groupId: g.id }, cy)).ok, false, "looking isn't joining");
    assert.equal((await run("pickem-group-join", { code: "AAAAAAAAAA" }, cy)).ok, false);
  });

  it("hides what others picked until the game starts, then shows it", async () => {
    const g = await start();
    await pick("1"); await pick("2", bo);
    const before = await ok("pickem-group", { groupId: g.id });
    assert.deepEqual(before.games, []);
    assert.equal(JSON.stringify(before).includes("Blues"), false);
    assert.deepEqual(before.table.map((r) => r.waiting), [1, 1]);
    at("2026-12-26T18:00:00Z"); final("100", 0, 3);
    const after = await ok("pickem-group", { groupId: g.id });
    assert.deepEqual(after.games[0].picks.map((p) => [p.name, p.choiceName, p.result]).sort(), [["ann", "Reds", "lost"], ["bo", "Blues", "won"]]);
    assert.deepEqual(after.table.map((r) => [r.place, r.name, r.won, r.lost, r.week.won]), [[1, "bo", 1, 0, 1], [2, "ann", 0, 1, 0]]);
    assert.equal(JSON.stringify(after).includes('"userId"'), false);
    assert.deepEqual((await ok("pickem-groups", {}, bo)).groups.map((x) => [x.name, x.place]), [["Sunday crew", 1]]);
  });

  it("keeps picks hidden when the start slips, or the game is put off", async () => {
    const g = await start();
    await pick("1"); await pick("2", bo);
    at("2026-12-26T15:05:00Z");
    assert.deepEqual((await ok("pickem-group", { groupId: g.id })).games, [], "past the hour but not under way");
    set("100", { date: "2026-12-26T17:00Z" });
    assert.deepEqual((await ok("pickem-group", { groupId: g.id })).games, []);
    assert.equal((await pick("2")).ok, true, "and it can be picked again until the new start");
    at("2026-12-26T17:01:00Z"); set("100", { state: "post", name: "STATUS_POSTPONED" });
    assert.deepEqual((await ok("pickem-group", { groupId: g.id })).games, []);
    set("100", { state: "in", name: "STATUS_FIRST_HALF", date: "2026-12-26T17:00Z" });
    assert.equal((await ok("pickem-group", { groupId: g.id })).games[0].picks.length, 2);
  });

  it("counts only its own sport, from when it began, and equal records share a place", () => {
    const g = { sport: "soccer", createdAt: "2026-12-20T00:00:00Z", members: [{ userId: "a" }, { userId: "b" }, { userId: "c" }] };
    const p = (sport, startAt, result) => ({ key: startAt + sport, sport, start: startAt, result });
    const picks = { a: [p("soccer", "2026-12-26T15:00:00Z", "won"), p("soccer", "2026-12-01T15:00:00Z", "won")], b: [p("soccer", "2026-12-26T15:00:00Z", "won"), p("hockey", "2026-12-26T15:00:00Z", "won")], c: [] };
    const t = groupTable(g, (id) => picks[id], (m) => m.userId, Date.parse("2026-12-26T20:00:00Z"));
    assert.deepEqual(t.map((r) => [r.name, r.place, r.tied, r.won]), [["a", 1, true, 1], ["b", 1, true, 1], ["c", 3, false, 0]]);
    assert.equal(weekStart(Date.parse("2026-12-27T20:00:00Z")), "2026-12-21");
    assert.equal(weekStart(Date.parse("2026-12-28T20:00:00Z")), "2026-12-28");
  });

  it("the owner can remove someone, which changes the code; others can't", async () => {
    const g = await start();
    assert.match((await run("pickem-group-leave", { groupId: g.id, remove: 0 }, bo)).error, /Only the person/);
    assert.match((await run("pickem-group-leave", { groupId: g.id, remove: 1, name: "someone else" })).error, /isn't in the group/);
    await ok("pickem-group-leave", { groupId: g.id, remove: 1, name: "bo" });
    assert.equal((await run("pickem-group", { groupId: g.id }, bo)).ok, false);
    assert.equal((await run("pickem-group-join", { code: g.code }, bo)).ok, false);
  });

  it("passes to the next person when its owner leaves, and ends with the last", async () => {
    const g = await start();
    await ok("pickem-group-leave", { groupId: g.id });
    assert.equal((await ok("pickem-groups", {}, bo)).groups[0].owner, true);
    await ok("pickem-group-leave", { groupId: g.id }, bo);
    assert.equal(globalThis._concordSTATE.sportsLens.pickGroups.size, 0);
  });
});
