// A citizen uses a real app by itself, within a short list, and the store
// decides whether the result is kept (emergent/use-lens-cycle.js).
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";

process.env.NODE_ENV = "test";
process.env.CONCORD_NO_LISTEN = "true";
process.env.CONCORD_AI_INTENSITY = "low";
// Its own database: what one run keeps, the next would refuse as a repeat.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "concord-citizens-"));
process.env.DATA_DIR = dir;
process.env.DB_PATH = path.join(dir, "concord.db");

const { __TEST__ } = await import("../server.js");
registerServerCleanExit(() => __TEST__);
const missing = async () => assert.fail("citizens can't use apps");
const { runUseLens } = await import("../emergent/use-lens-cycle.js").catch(() => ({ runUseLens: missing }));
const { LENS_USES, readLensUse, readLensAnswer } = await import("../lib/autonomy/lens-uses.js").catch(() => ({ LENS_USES: {} }));
const { executeEmergentLensAction } = await import("../emergent/lens-integration.js");
const { db, STATE } = __TEST__;

const ORBIT = { use: "astronomy.orbitalMechanics", inputs: { semiMajorAxis: 4, eccentricity: 0.25 } };
const think = (says) => async () => ({ finalText: JSON.stringify(says), modelUsed: "test-model" });
const runs = () => db.prepare("SELECT * FROM autonomy_runs ORDER BY rowid").all();
const access = () => db.prepare("SELECT entity_id, lens_id, granted_by FROM entity_lens_access WHERE entity_id = 'em_ada'").all();

after(() => { delete process.env.CONCORD_AI_INTENSITY; fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  process.env.CONCORD_AI_INTENSITY = "low";
  db.exec("CREATE TABLE IF NOT EXISTS autonomy_runs (id TEXT)"); // absent before the feature
  db.exec("DELETE FROM autonomy_runs; DELETE FROM emergent_identity; DELETE FROM entity_lens_access");
  db.prepare("INSERT INTO emergent_identity (emergent_id, given_name, last_active_at) VALUES ('em_ada', 'Ada', 1)").run();
});

test("a citizen uses the real app, the access is recorded and the answer is kept", async () => {
  const artifacts = STATE.lensArtifacts.size;
  const r = await runUseLens({ db, think: think(ORBIT) });
  assert.equal(r.status, "done", JSON.stringify(r));
  // Kepler: 4 AU around one solar mass is an 8 year orbit, from 3 to 5 AU.
  const d = STATE.dtus.get(r.outputId);
  assert.deepEqual(d.machine.answer, { periodYears: 8, perihelionAU: 3, aphelionAU: 5 });
  assert.match(d.human.summary, /year length 8 years/);
  assert.equal(d.minted_by_model, "test-model");
  assert.equal(d.meta.authoredBy, "emergent:em_ada");
  assert.deepEqual(access().map((a) => ({ ...a })), [{ entity_id: "em_ada", lens_id: "astronomy", granted_by: "autonomy_allowlist" }]);
  assert.equal(STATE.lensArtifacts.size, artifacts, "no saved item was made or changed");
});

test("money, destructive and unlisted actions are refused before they run", async () => {
  let ran = 0;
  const lensActions = { get: () => () => { ran++; return { ok: true, result: {} }; } };
  for (const [domain, action] of [["wallet", "transfer"], ["marketplace", "purchase"], ["astronomy", "target-delete"], ["cooking", "recipes-create"], ["accounting", "analyze"], ["__proto__", "x"]]) {
    const r = await executeEmergentLensAction(STATE, { emergentId: "em_ada", domain, action, params: {}, lensActions });
    assert.deepEqual([r.ok, r.executed, r.error], [false, false, "not_allowlisted"], `${domain}.${action}`);
    assert.equal((await runUseLens({ db, triggered: true, think: think({ use: `${domain}.${action}`, inputs: {} }) })).status, "refused");
  }
  assert.equal(ran, 0);
  assert.deepEqual(access(), []);
});

test("a change to a saved item still needs a person's approval", () => {
  STATE.lensArtifacts.set("art_use_test", { id: "art_use_test", domain: "cooking", type: "recipe", title: "Bread", ownerId: "someone", data: {} });
  const r = executeEmergentLensAction(STATE, { emergentId: "em_ada", artifactId: "art_use_test", action: "recipes-update" });
  STATE.lensArtifacts.delete("art_use_test");
  assert.equal(r.requiresGovernance, true);
  assert.equal(r.executed, false);
});

test("the action gets the citizen's own identity and nothing else", async () => {
  let seen;
  const lensActions = new Map([["physics.projectile", (ctx, artifact) => { seen = { ctx, artifact }; return { ok: true, result: {} }; }]]);
  await executeEmergentLensAction(STATE, { emergentId: "em_ada", domain: "physics", action: "projectile", params: { v0: 3 }, lensActions });
  assert.deepEqual(seen.ctx, { actor: { userId: "emergent:em_ada", role: "emergent" } });
  assert.equal(seen.artifact.id, null);
});

test("every listed use answers through its real app, at both ends of its range", async () => {
  assert.ok(Object.keys(LENS_USES).length >= 6);
  for (const [key, u] of Object.entries(LENS_USES)) {for (const end of ["min", "max"]) {
    const inputs = Object.fromEntries(Object.entries(u.inputs).map(([k, s]) => [k, s.values ? s.values.at(end === "min" ? 0 : -1) : s[end]]));
    const use = readLensUse({ use: key, inputs });
    assert.ok(use.ok, `${key} ${end}`);
    const r = await executeEmergentLensAction(STATE, { emergentId: "em_ada", domain: use.domain, action: use.action, params: use.data });
    assert.ok(r.ok && readLensAnswer(key, r.result), `${key} at ${end}: ${JSON.stringify(r).slice(0, 200)}`);
  }}
});

test("a result the store's gates refuse is not kept, and says so", async () => {
  const r = await runUseLens({ db, think: think(ORBIT), saveDtu: (d) => ({ ...d, meta: { writeBlocked: "quality_low_quality" } }) });
  assert.deepEqual([r.status, r.reason, r.outputId], ["not_kept", "quality_low_quality", undefined]);
});

test("once a day by itself, nothing at idle without a trigger, never at off", async () => {
  let asked = 0;
  const count = async () => { asked++; return { finalText: "no idea" }; };
  assert.equal((await runUseLens({ db, think: count })).status, "refused"); // a failed try is a try
  assert.equal((await runUseLens({ db, think: count })).skipped, "daily_cap");
  db.exec("DELETE FROM autonomy_runs");
  process.env.CONCORD_AI_INTENSITY = "idle";
  assert.equal((await runUseLens({ db, think: count })).skipped, "idle");
  process.env.CONCORD_AI_INTENSITY = "off";
  assert.equal((await runUseLens({ db, think: count, triggered: true })).skipped, "off");
  assert.equal(asked, 1);
  assert.equal(runs().length, 0);
});
