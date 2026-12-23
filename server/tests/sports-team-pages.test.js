// The team and player pages (server/lib/sports/teams.js and players.js), run
// against small samples cut from real ESPN answers in fixtures/sports-espn.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import registerSportsActions from "../domains/sports.js";
import { clearExternalFetchCache } from "../lib/external-fetch.js";
import { clearEspnCache } from "../lib/sports/espn-client.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";

const ACTIONS = new Map();
const call = (name, params) => ACTIONS.get(name)({ actor: null }, { id: null, data: {}, meta: {} }, params);
const fx = (name) => JSON.parse(readFileSync(new URL(`./fixtures/sports-espn/${name}.json`, import.meta.url), "utf8"));
let asked = [];

/** Answers each address from the first pattern it matches. An Error in the list makes ESPN fail there. */
function espn(routes) {
  asked = [];
  const answer = async (url) => {
    asked.push(String(url));
    const hit = routes.find(([re]) => re.test(String(url)));
    if (!hit || hit[1] instanceof Error) throw hit?.[1] || new Error(`nothing set for ${url}`);
    return { ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), json: async () => hit[1], text: async () => JSON.stringify(hit[1]) };
  };
  __setPublicFetchTestTransport(answer);
  globalThis.fetch = answer;
}
const KNICKS = () => [
  [/teams\/18\/schedule/, fx("team-nba-schedule")], [/teams\/18\/roster/, fx("team-nba-roster")], [/teams\/18\/athletes\/statistics/, fx("team-nba-stats")],
  [/news\?team=18/, fx("team-nba-news")], [/standings/, fx("standings-nba")], [/teams\/18$/, fx("team-nba")],
];
const BRUNSON = () => [[/3934672\/stats/, fx("player-nba-career")], [/3934672\/overview/, fx("player-nba-overview")], [/3934672$/, fx("player-nba")]];
const failing = (routes, re) => routes.map(([r, v]) => (r.source === re.source ? [r, new Error("boom")] : [r, v]));

before(() => registerSportsActions((_d, name, fn) => ACTIONS.set(name, fn)));
beforeEach(() => { clearExternalFetchCache(); clearEspnCache(); });

describe("sport-team", () => {
  it("has the team's look, record, ground, coach, games, players and table", async () => {
    espn(KNICKS());
    const { ok, result: r } = await call("sport-team", { league: "nba", teamId: "18" });
    assert.equal(ok, true);
    assert.deepEqual(r.missing, []);
    assert.equal(r.team.name, "New York Knicks");
    assert.deepEqual([r.team.place, r.team.nick], ["New York", "Knicks"]);
    assert.match(r.team.color, /^[0-9a-f]{6}$/);
    assert.match(r.team.alt, /^[0-9a-f]{6}$/);
    assert.match(r.team.record.total, /^\d+-\d+$/);
    assert.equal(r.team.venue.name, "Madison Square Garden");
    assert.match(r.team.venue.photo, /^https:\/\/a\.espncdn\.com\//);
    assert.equal(r.coach, "Mike Brown");
    assert.ok(r.table.rows.some((x) => x.id === "18"));
    assert.deepEqual(r.games.map((g) => g.start), [...r.games.map((g) => g.start)].sort());
  });

  it("gives each finished game from this team's side, and no score to one still to come", async () => {
    espn(KNICKS());
    const { result: r } = await call("sport-team", { league: "nba", teamId: "18" });
    const done = r.games.filter((g) => g.state === "final"), ahead = r.games.filter((g) => g.state === "scheduled");
    assert.equal(done.length, 3);
    assert.equal(ahead.length, 2);
    for (const g of done) {
      assert.notEqual(g.opponent.id, "18");
      assert.equal(g.result, g.us > g.them ? "W" : "L");
    }
    for (const g of ahead) assert.deepEqual([g.us, g.them, g.result], [null, null, null]);
  });

  it("puts each player's season numbers beside their profile", async () => {
    espn(KNICKS());
    const { result: r } = await call("sport-team", { league: "nba", teamId: "18" });
    const brunson = r.roster.flatMap((g) => g.players).find((p) => p.id === "3934672");
    assert.equal(brunson.name, "Jalen Brunson");
    assert.equal(brunson.number, "11");
    assert.equal(brunson.stats.game.avgPoints.label, "PTS");
    assert.match(brunson.stats.game.avgPoints.value, /^\d+\.\d$/);
  });

  it("still opens when one ESPN page fails, and names what's missing", async () => {
    for (const [re, name] of [[/teams\/18\/schedule/, "games"], [/teams\/18\/roster/, "roster"], [/standings/, "standings"], [/teams\/18\/athletes\/statistics/, "player stats"], [/news\?team=18/, "news"]]) {
      clearExternalFetchCache(); clearEspnCache();
      espn(failing(KNICKS(), re));
      const { ok, result: r } = await call("sport-team", { league: "nba", teamId: "18" });
      assert.equal(ok, true, name);
      assert.deepEqual(r.missing, [name]);
    }
  });

  it("is a plain failure when ESPN won't say who the team is", async () => {
    espn(failing(KNICKS(), /teams\/18$/));
    const r = await call("sport-team", { league: "nba", teamId: "18" });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "source_down");
  });

  it("leaves out betting and fantasy headlines", async () => {
    const sample = fx("team-nba-news");
    assert.ok(sample.articles.some((a) => /odds/i.test(a.headline)), "the sample should contain one to filter");
    espn(KNICKS());
    const { result: r } = await call("sport-team", { league: "nba", teamId: "18" });
    assert.ok(r.news.length > 0);
    for (const n of r.news) {
      assert.doesNotMatch(`${n.headline} ${n.about} ${n.url}`, /\b(odds|betting|parlay|wager|fantasy)\b/i);
      assert.match(n.url, /^https:\/\/([a-z0-9-]+\.)*espn\.com\//);
    }
  });

  it("works out college football's losses and win rate from its record, best team first", async () => {
    const team = { team: { id: "61", location: "Georgia", name: "Bulldogs", displayName: "Georgia Bulldogs", groups: { id: "8" } } };
    espn([[/standings\?group=8/, fx("standings-ncaaf")], [/teams\/61$/, team]]);
    const { result: r } = await call("sport-team", { league: "ncaaf", teamId: "61" });
    const row = Object.fromEntries(r.table.columns.map((c, i) => [c, r.table.rows.find((x) => x.id === "61").cells[i]]));
    assert.deepEqual([row.W, row.L, row.Pct], ["12", "1", ".923"]);
    assert.equal(r.team.record.total, "12-1");
    const pct = r.table.rows.map((x) => Number(x.cells[r.table.columns.indexOf("Pct")]));
    assert.deepEqual(pct, [...pct].sort((a, b) => b - a));
  });

  it("refuses anything but a known league and a number, without asking ESPN", async () => {
    espn([]);
    for (const p of [{ league: "nope", teamId: "18" }, { league: "nba", teamId: "18/../../x" }, { league: "nba" }]) assert.equal((await call("sport-team", p)).ok, false);
    assert.equal(asked.length, 0);
  });
});

describe("sport-player", () => {
  it("has the player, every season, recent games and awards", async () => {
    espn(BRUNSON());
    const { ok, result: r } = await call("sport-player", { league: "nba", athleteId: "3934672" });
    assert.equal(ok, true);
    assert.deepEqual(r.missing, []);
    assert.equal(r.player.name, "Jalen Brunson");
    assert.equal(r.player.born, "1996-08-31");
    assert.equal(r.player.team.id, "18");
    assert.equal(r.career[0].rows.length, 3);
    assert.equal(r.career[0].rows.at(-1).team, "NY");
    assert.equal(r.career[0].rows.at(-1).cells.length, r.career[0].columns.length);
    assert.equal(r.career[0].total.length, r.career[0].columns.length);
    assert.equal(r.recent.rows.length, 2);
    assert.match(r.recent.rows[0].result, /^[WL]$/);
    assert.ok(r.awards.length > 0);
  });

  it("carries no projections, fantasy or betting", async () => {
    espn(BRUNSON());
    const sent = JSON.stringify(await call("sport-player", { league: "nba", athleteId: "3934672" }));
    assert.doesNotMatch(sent, /projected|fantasy|rotowire|\bbet\b|\bodds\b/i);
  });

  it("drops a table that is nothing but zeros", async () => {
    const career = fx("player-nba-career");
    career.categories.push({ name: "defensive", displayName: "Defense", labels: ["GP", "TOT", "AVG"], statistics: [{ season: { displayName: "2026" }, stats: ["14", "0", "0.0"] }] });
    espn([[/3934672\/stats/, career], ...BRUNSON()]);
    const { result: r } = await call("sport-player", { league: "nba", athleteId: "3934672" });
    assert.ok(!r.career.some((c) => c.id === "defensive"));
  });

  it("puts the player's own team first in a score, and renames what a fan would misread", async () => {
    const team = { id: "9", displayName: "Away", abbreviation: "AWY" };
    const game = (id, gameResult, score) => ({ [id]: { id, gameDate: "2026-12-20T00:00Z", atVs: "@", gameResult, score, opponent: team } });
    const overview = { gameLog: { displayName: "Recent Games", events: { ...game("1", "L", "5-4 OT"), ...game("2", "W", "8-2") }, statistics: [{ labels: ["G"], events: [{ eventId: "1", stats: ["1"] }, { eventId: "2", stats: ["2"] }] }] } };
    const career = { categories: [{ name: "center", displayName: "Regular Season", labels: ["G", "SOG", "40-49\t"], displayNames: ["Goals", "Shootout Goals", "From 40"], statistics: [{ season: { displayName: "26-27" }, stats: ["13", "1", "2"] }] }] };
    espn([[/overview/, overview], [/\/stats/, career], [/athletes\/7$/, { athlete: { id: "7", displayName: "Matty B" } }]]);
    const { result: r } = await call("sport-player", { league: "nhl", athleteId: "7" });
    assert.deepEqual(r.recent.rows.map((g) => g.score), ["4–5 OT", "8–2"]);
    assert.deepEqual(r.career[0].columns.map((c) => c.label), ["G", "SHO", "40-49"]);
    assert.equal(r.career[0].name, "Regular Season");
  });

  it("refuses the field the site keeps for the signed-in person", async () => {
    assert.equal((await call("sport-player", { league: "nba", playerId: "3934672" })).ok, false);
  });

  it("soccer has no career page, so a season is split by competition", async () => {
    const overview = { statistics: { labels: ["STRT", "G"], displayNames: ["Starts", "Total Goals"], splits: [{ displayName: "2026-27 Premier League", stats: ["7", "3"] }] } };
    espn([[/overview/, overview], [/athletes\/280555$/, { athlete: { id: "280555", displayName: "Bukayo Saka" } }]]);
    const { result: r } = await call("sport-player", { league: "eng.1", athleteId: "280555" });
    assert.deepEqual(r.missing, []);
    assert.deepEqual(r.career[0].rows, [{ season: "2026-27 Premier League", team: null, cells: ["7", "3"] }]);
    assert.ok(!asked.some((u) => /\/stats$/.test(u)));
  });

  it("opens without a career when ESPN doesn't answer for it, and fails plainly without the player", async () => {
    espn(failing(BRUNSON(), /3934672\/stats/));
    const r = await call("sport-player", { league: "nba", athleteId: "3934672" });
    assert.deepEqual([r.ok, r.result.missing], [true, ["career"]]);
    clearExternalFetchCache(); clearEspnCache();
    espn(failing(BRUNSON(), /3934672$/));
    assert.equal((await call("sport-player", { league: "nba", athleteId: "3934672" })).ok, false);
    assert.equal((await call("sport-player", { league: "nba", athleteId: "../x" })).ok, false);
  });
});
