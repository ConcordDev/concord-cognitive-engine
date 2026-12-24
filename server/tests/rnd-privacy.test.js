// A person's ideas in the R&D engine are theirs: another account can't list,
// open or add to them, and a finished run isn't published for them.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import registerRnd from "../domains/rnd.js";
import registerHypothesis from "../domains/hypothesis.js";
import { getHypothesis } from "../emergent/hypothesis-engine.js";
import { createUserDispatchRouter } from "../routes/user-dispatch.js";
import registerDomainRoutes from "../routes/domain.js";

const macros = new Map(), actions = new Map();
registerRnd((d, n, fn) => macros.set(`${d}.${n}`, fn));
registerHypothesis((d, n, fn) => actions.set(`${d}.${n}`, fn));
let db;
const ctx = (id, role = "user") => ({ db, userId: id, actor: id ? { userId: id, id, role } : null });
const run = (name, who, input) => macros.get(`rnd.${name}`)(who, input);
const ana = () => ctx("ana"), ben = () => ctx("ben");
const mentions = (r, text) => JSON.stringify(r).includes(text);

let server, base;
const post = async (path, user, body) => (await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", "x-user": user }, body: JSON.stringify(body) })).json();

before(async () => {
  db = new Database(":memory:");
  await runMigrations(db);
  globalThis._concordSTATE = {};
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = req.headers["x-user"] ? { id: req.headers["x-user"], role: "user" } : null; next(); });
  app.use("/dispatch", createUserDispatchRouter({ STATE: {} }));
  const makeCtx = (req) => ctx(req.user?.id);
  registerDomainRoutes(app, new Proxy({ makeCtx, runMacro: async () => ({ ok: false }), asyncHandler: (f) => (q, s, n) => Promise.resolve(f(q, s, n)).catch(n), STATE: {}, db }, { get: (t, k) => (k in t ? t[k] : () => (_q, _s, n) => n?.()) }));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections?.(); server.close(); });

describe("the R&D engine keeps each person's ideas to them", () => {
  const SECRET = "A graphene seal holds helium at room temperature for a year";
  let id;
  before(async () => { id = (await run("hypothesize", ana(), { statement: SECRET })).hypothesis.id; });

  it("lists and opens an idea for its owner only", async () => {
    assert.ok(mentions(await run("hypotheses", ana()), SECRET));
    assert.equal((await run("hypothesis_get", ana(), { id })).ok, true);
    for (const who of [ben(), ctx(null)]) {
      assert.ok(!mentions(await run("hypotheses", who), SECRET));
      assert.deepEqual(await run("hypothesis_get", who, { id }), { ok: false, reason: "not_found" });
    }
  });

  it("takes evidence from its owner only", async () => {
    const before = JSON.stringify(getHypothesis(id));
    assert.deepEqual(await run("hypothesis_evidence", ben(), { id, side: "against", dtuId: "d1", weight: 1 }), { ok: false, reason: "not_found" });
    assert.equal(JSON.stringify(getHypothesis(id)), before);
    assert.equal((await run("hypothesis_evidence", ana(), { id, side: "for", dtuId: "d1", weight: 0.5, summary: "held a week" })).ok, true);
  });

  it("keeps a run's idea and its written-up result private", async () => {
    const goal = "Hold helium behind a two-layer seal without a pump";
    const r = await run("run", ana(), { goal });
    assert.ok(!mentions(await run("hypotheses", ben()), goal));
    const row = db.prepare("SELECT visibility, creator_id FROM dtus WHERE id = ?").get(r.dtuId);
    assert.equal(row.creator_id, "ana");
    assert.notEqual(row.visibility, "public");
  });

  it("is just as closed through the command bar", async () => {
    assert.ok(mentions(await post("/dispatch/run", "ana", { action: "hypotheses" }), SECRET));
    assert.ok(!mentions(await post("/dispatch/run", "ben", { action: "hypotheses" }), SECRET));
    assert.ok(mentions(await post("/dispatch/run", "ana", { action: "hypo-status", target: id }), SECRET));
    assert.ok(!mentions(await post("/dispatch/run", "ben", { action: "hypo-status", target: id }), SECRET));
  });

  it("is just as closed through the web address for it", async () => {
    const before = JSON.stringify(getHypothesis(id));
    for (const [path, body] of [["evidence", { supports: false, dtuId: "d2", weight: 1, evidence: "no" }], ["experiment", { description: "ben's test" }]]) {
      assert.equal((await post(`/api/hypothesis/${id}/${path}`, "ben", body)).ok, false, path);
    }
    assert.equal(JSON.stringify(getHypothesis(id)), before);
    assert.equal((await post(`/api/hypothesis/${id}/experiment`, "ana", { description: "weigh it monthly" })).ok, true);
  });

  it("won't write a dataset's result onto someone else's idea", async () => {
    const call = (n, params) => actions.get(`hypothesis.${n}`)(ben(), { data: {} }, params);
    const csv = ["a,b", ...Array.from({ length: 12 }, (_, i) => `${i},${i * 2 + (i % 3)}`)].join("\n");
    const made = await call("datasetImport", { name: "mine", csv, hypothesisId: id });
    assert.equal(made.ok, true, JSON.stringify(made));
    const before = JSON.stringify(getHypothesis(id));
    const out = await call("runTestOnDataset", { datasetId: made.result.id, test: "correlation", columns: ["a", "b"] });
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.equal(JSON.stringify(getHypothesis(id)), before);
  });
});
