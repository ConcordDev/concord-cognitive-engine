// The explorer reads only what the person asking may read.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { exploreAdjacent, getExplorationHistory } from "../emergent/reality-explorer.js";

const note = (id, ownerId, visibility, strength) => [id, { id, ownerId, creatorId: ownerId, visibility, scope: visibility === "public" ? "global" : "personal", human: { summary: `beam strength ${id}` }, machine: { strength } }];
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map([note("a1", "ada", "private", 10), note("a2", "ada", "private", 20), note("b1", "ben", "private", 99), note("p1", "cyn", "public", 30)]) }; });
const limits = { strength: { min: 0, max: 100 } };

test("another person's private records are neither shown nor used", async () => {
  const found = await exploreAdjacent(limits, "physics", "ada");
  assert.deepEqual(found.knownMatches.map((m) => m.id).sort(), ["a1", "a2", "p1"]);
  assert.doesNotMatch(JSON.stringify(found), /"b1"|beam strength b1/);
  assert.ok(Math.max(...found.adjacentRealities.map((x) => x.configuration.strength)) < 99);
});

test("a person's searches are their own", async () => {
  await exploreAdjacent({ secret_alloy: { min: 1, max: 2 } }, "metals", "ada");
  assert.ok(getExplorationHistory(20, "ada").explorations.some((e) => e.domain === "metals"));
  assert.equal(getExplorationHistory(20, "ben").explorations.length, 0);
});

test("a frosty day is not below absolute zero", async () => {
  const dtus = (key, a, b) => { globalThis._concordSTATE.dtus = new Map([a, b].map((v, i) => [`t${i}`, { id: `t${i}`, ownerId: "ada", creatorId: "ada", human: { summary: key }, machine: { [key]: v } }])); return exploreAdjacent({ [key]: { min: -500, max: 500 } }, "x", "ada"); };
  assert.ok((await dtus("temperature", -5, 5)).adjacentRealities.every((x) => x.physicsCheck.valid));
  assert.ok((await dtus("temperature_k", 1, 50)).adjacentRealities.some((x) => !x.physicsCheck.valid));
});
