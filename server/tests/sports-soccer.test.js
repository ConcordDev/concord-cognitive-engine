// Soccer: goals and cards by the minute, line-ups on a pitch, level scores and shootouts.
// Recorded from ESPN and trimmed.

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
  const r = await ACTIONS.get(name)({ actor: { userId: "anon" } }, { id: null, data: {}, meta: {} }, params);
  assert.equal(r.ok, true, r.error);
  return r.result;
};
const boardOf = (raw, league = "eng.1") => call("sport-board", { league }, raw);
const pageOf = (raw, league = "eng.1") => call("sport-event", { league, eventId: "401879203" }, raw);

before(() => registerSportsActions((_d, name, fn) => ACTIONS.set(name, fn)));
beforeEach(() => { clearExternalFetchCache(); clearEspnCache(); });

describe("the soccer board", () => {
  it("names each side's scorers with the minute, and gives an own goal to the side it counted for", async () => {
    const [, draw, own] = (await boardOf(fx("soccer-board"))).events;
    const goal = own.detail.goals.find((g) => g.how === "Own goal");
    assert.deepEqual([goal.side, goal.name, goal.minute], ["home", "A. Herrero", "23'"]);
    assert.deepEqual([draw.away.score === draw.home.score, draw.away.winner, draw.home.winner], [true, false, false]);
  });

  it("every goal in the score has a scorer listed", async () => {
    for (const raw of [fx("soccer-board"), fx("soccer-board-knockout")]) {
      clearEspnCache(); clearExternalFetchCache();
      const events = (await boardOf(raw)).events.flatMap((e) => ["home", "away"].map((side) => [e, side]));
      for (const [e, side] of events) {
        assert.equal(e.detail.goals.filter((g) => g.side === side).length, e[side].score, `${e.home.name} ${side}`);
      }
    }
  });

  it("a shootout is counted beside the score, not in it, and a second leg carries the total", async () => {
    const [pens, leg] = (await boardOf(fx("soccer-board-knockout"), "uefa.champions")).events;
    assert.deepEqual([pens.home.score, pens.away.score, pens.detail.shootout, pens.home.winner], [1, 1, { away: 3, home: 4 }, true]);
    assert.deepEqual([leg.detail.shootout, leg.detail.aggregate], [null, { away: 3, home: 5 }]);
  });

  it("before kickoff there are no goals, cards or shootout", async () => {
    const [e] = (await boardOf(fx("soccer-board-pre"))).events;
    assert.deepEqual([e.state, e.home.score, e.detail], ["scheduled", null, { goals: [], reds: [], shootout: null, aggregate: null }]);
  });

  it("an abandoned match isn't called a result", async () => {
    const raw = fx("soccer-board");
    Object.assign(raw.events[0].status.type, { name: "STATUS_ABANDONED", state: "post", shortDetail: "Abandoned" });
    const [e] = (await boardOf(raw)).events;
    assert.deepEqual([e.state, e.statusText, e.home.score], ["canceled", "Abandoned", null]);
  });
});

describe("the soccer match page", () => {
  it("has the match in order: goals with the score and the assist, cards, changes and the breaks", async () => {
    const t = (await pageOf(fx("soccer-summary-red"))).timeline;
    assert.deepEqual(t.slice(0, 4).map((x) => [x.kind, x.minute, x.side]), [["goal", "4'", "home"], ["red", "31'", "home"], ["sub", "33'", "home"], ["goal", "34'", "away"]]);
    assert.deepEqual([t[0].name, t[0].other, t[0].home, t[0].away], ["Dango Ouattara", "Igor Thiago", 1, 0]);
    assert.deepEqual([t[2].name, t[2].other], ["Hákon Valdimarsson", "Mikkel Damsgaard"]);
    assert.equal(t[3].how, "Free kick");
    assert.deepEqual(t.filter((x) => x.kind === "break").map((x) => [x.text, x.home, x.away]), [["Half time", 1, 1], ["Full time", 1, 4]]);
  });

  it("puts each eleven where they play, front to back, and lists who came on for whom", async () => {
    const { home, away } = (await pageOf(fx("soccer-summary-red"))).lineups;
    for (const l of [home, away]) {
      assert.deepEqual(l.rows.map((r) => r.length), [1, ...l.formation.split("-").map(Number)]);
      assert.equal(new Set(l.rows.flat().map((p) => p.id)).size, 11);
    }
    assert.equal(home.rows[0][0].name, "Caoimhín Kelleher");
    assert.equal(home.rows[0][0].red, "31'");
    const on = home.bench.find((p) => p.name === "Hákon Valdimarsson");
    assert.deepEqual([on.on, on.for], ["33'", "Mikkel Damsgaard"]);
    assert.equal(home.rows.flat().find((p) => p.name === "Mikkel Damsgaard").off, "33'");
    assert.ok(home.bench.some((p) => !p.on), "the ones who never came on are there too");
  });

  it("a formation it doesn't know is listed, not guessed at", async () => {
    const raw = fx("soccer-summary-red");
    raw.rosters[0].formation = "2-3-5";
    const l = (await pageOf(raw)).lineups.home;
    assert.equal(l.rows, null);
    assert.equal(l.starters.length, 11);
  });

  it("lists a shootout kick by kick in the order they were taken", async () => {
    const p = await pageOf(fx("soccer-summary-pens"), "uefa.champions");
    assert.deepEqual(p.shootout.slice(0, 4).map((k) => [k.side, k.name, k.scored]), [["home", "Gonçalo Ramos", true], ["away", "Viktor Gyökeres", true], ["home", "Désiré Doué", true], ["away", "Eberechi Eze", false]]);
    assert.equal(p.shootout.length, 10);
    assert.equal(p.timeline.at(-1).text, "End of extra time");
  });

  it("compares the teams with real counts, not ESPN's rounded shares, and leaves betting out", async () => {
    const p = await pageOf(fx("soccer-summary-red"));
    const stat = (label) => p.teamStats.find((s) => s.label === label);
    assert.equal(stat("Possession").home, "42.9%");
    assert.equal(stat("Passes completed").home, "243 of 331");
    assert.ok(p.commentary.length > 0 && p.commentary.every((c) => c.text));
    assert.doesNotMatch(JSON.stringify(p), /odds|spread|moneyline|pickcenter/i);
  });

  it("before line-ups are out, or in a league that sends less, there are no empty shells", async () => {
    const raw = fx("soccer-summary-red");
    for (const k of ["rosters", "keyEvents", "boxscore", "commentary", "shootout"]) delete raw[k];
    const p = await pageOf(raw);
    assert.deepEqual([p.timeline, p.lineups, p.teamStats, p.commentary, p.shootout], [[], { away: null, home: null }, [], [], []]);
  });
});
