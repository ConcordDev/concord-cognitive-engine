// One AI paper was copied into the feed, AI, fitness and sports apps, with an
// empty summary. A public DTU now goes to the one app it is about, or nowhere.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";

process.env.NODE_ENV = "test";
process.env.CONCORD_NO_LISTEN = "true";
let T;
registerServerCleanExit(() => T);
before(async () => { ({ __TEST__: T } = await import("../server.js")); });

const PAPER = {
  tier: "regular", ownerId: "system", visibility: "public", source: "arxiv",
  title: "Strength in numbers: training a transformer team",
  tags: ["science", "fitness", "sports", "ai", "feed"],
  human: { summary: "We study inference cost for a large language model built from many smaller transformer models, each with its own embedding." },
  core: { claims: ["Deep learning models can share one embedding."] },
};
const add = (id, over = {}) => { const d = { ...structuredClone(PAPER), id, ...over }; T.STATE.dtus.set(id, d); return d; };
const sync = () => T.runMacro("autotag", "sync_lenses", {}, T.makeInternalCtx("test"));
const copies = (id) => [...T.STATE.lensArtifacts.values()].filter((a) => a.data?.dtuId === id);

test("an AI paper tagged fitness and sports lands once, in AI", async () => {
  add("b4_paper");
  await sync();
  assert.deepEqual(copies("b4_paper").map((a) => a.domain), ["ai"]);
  assert.match(copies("b4_paper")[0].data.summary, /inference cost/);
  await sync();
  assert.equal(copies("b4_paper").length, 1, "running it again adds nothing");
});

test("tagging everything at boot follows the same rule", async () => {
  add("b4_retro", { title: "Training a second transformer team", hash: "x" });
  await T.runMacro("autotag", "retro", {}, T.makeInternalCtx("test"));
  assert.ok(T.STATE.dtus.get("b4_retro").tags.length >= 5, "it still gets its tags");
  assert.deepEqual(copies("b4_retro").map((a) => a.domain), ["ai"]);
});

test("a DTU that states its domain goes there", async () => {
  add("b4_stated", { domain: "physics" });
  await sync();
  assert.deepEqual(copies("b4_stated").map((a) => a.domain), ["physics"]);
});

test("nothing is copied without a summary, for a passing mention, or from a test", async () => {
  add("b4_blank", { human: { summary: "  " } });
  add("b4_passing", { title: "Notes from Tuesday", human: { summary: "We talked about the weather, then one team left early." }, core: {} });
  add("b4_walk", { title: "QA-walker transformer model check" });
  add("b4_caps", { title: "TEST_transformer model" });
  add("b4_tagged", { tags: ["ai", "test-fixture"] });
  await sync();
  for (const id of ["b4_blank", "b4_passing", "b4_walk", "b4_caps", "b4_tagged"]) assert.deepEqual(copies(id), [], id);
  add("b4_testing", { title: "How to test a transformer model" });
  await sync();
  assert.equal(copies("b4_testing").length, 1, "a title that only uses the word is kept");
});

test("the integrity repair does not put the extra copies back", async () => {
  const { runIntegrityCheckAsync } = await import("../lib/integrity-check.js");
  const { lensSyncDomain } = await import("../lib/lens-sync-domain.js").catch(() => ({}));
  const STATE = { dtus: new Map(), lensArtifacts: new Map(), lensDomainIndex: new Map() };
  STATE.dtus.set("p", { ...structuredClone(PAPER), id: "p" });
  const words = { ai: ["model", "transformer", "embedding", "inference"], sports: ["team", "training"], fitness: ["training", "strength"] };
  await runIntegrityCheckAsync(STATE, () => {}, { fix: true, lensDomainsOf: (d) => [lensSyncDomain?.(d, words)].filter(Boolean) });
  assert.deepEqual([...STATE.lensArtifacts.keys()], ["dtu_lens_ai_p"]);
});

test("what people make in an app is left alone", async () => {
  T.STATE.lensArtifacts.set("mine", { id: "mine", domain: "fitness", ownerId: "u1", title: "TEST day", data: {}, meta: { createdFrom: "user" } });
  await sync();
  assert.equal(T.STATE.lensArtifacts.get("mine").title, "TEST day");
});
