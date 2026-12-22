// The beam demo adds a textbook citation from a live lookup. A slow or failing
// lookup must cost the visitor the citation, never the solved numbers.
import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import createConkayDemoRouter from "../routes/conkay-demo.js";

const BEAM = "length=4000&height=300&flangeWidth=150&flangeThickness=12&webThickness=8&loadN=20000&support=simply-supported&material=steel-a992";

async function solveWith(valueEvidence) {
  const app = express();
  app.use(createConkayDemoRouter({ valueEvidence, store: () => ({ ok: false, reason: "not_stored" }) }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  try {
    const t0 = Date.now();
    const res = await fetch(`http://127.0.0.1:${server.address().port}/beam?${BEAM}`);
    return { status: res.status, body: await res.json(), ms: Date.now() - t0 };
  } finally { server.closeAllConnections(); server.close(); }
}

test("a lookup that never answers does not hold up the numbers", async () => {
  const r = await solveWith(() => new Promise(() => {}));
  assert.equal(r.status, 200);
  assert.ok(r.body.result.maxStressMPa > 0);
  assert.equal(r.body.result.evidence, undefined);
  assert.ok(r.ms < 5000, `took ${r.ms}ms`);
});

test("a failing lookup leaves the numbers as they were", async () => {
  const r = await solveWith(async () => { throw new Error("openstax is down"); });
  assert.equal(r.status, 200);
  assert.ok(r.body.result.maxStressMPa > 0);
  assert.equal(r.body.result.evidence, undefined);
});

test("a prompt lookup still attaches its citation", async () => {
  const r = await solveWith(async () => [{ title: "University Physics" }]);
  assert.deepEqual(r.body.result.evidence, [{ title: "University Physics" }]);
});
