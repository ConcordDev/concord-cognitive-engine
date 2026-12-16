// Lane pump hook wiring pins. The pump (pumpOnce) is the real cockpit pump and the
// hook is the real lane runtime; no model is called and no member code runs. A
// started code_ticket run is only a cockpit_runs row here.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ccDb } from "./_db.js";
import { openTicket, getTicket } from "../../lib/concord-code/ledger.js";
import { pumpOnce } from "../../lib/cockpit/pump.js";
import { SURFACE } from "../../lib/concord-code/lanes.js";
import { concordCodePumpHooks } from "../../lib/concord-code/pump-hooks.js";

const here = path.dirname(fileURLToPath(import.meta.url));
async function db() {
  const d = await ccDb();
  (await import(path.join(here, "..", "..", "migrations", "501_cockpit_runs.js"))).up(d);
  openTicket(d, { userId: "u1", ticket: { id: "T1", title: "fix T1", repo_kind: "concord", repo_id: "P1", suspected_area: ["lib/cart.js"], repro: "1. open cart", tier: "CHEAP" } });
  return d;
}
const runs = (d) => d.prepare("SELECT id, user_id FROM cockpit_runs WHERE surface = ?").all(SURFACE);

describe("Concord Code pump hooks", () => {
  test("flags off (the default): the hook does nothing on a real pump tick", async () => {
    const d = await db();
    await pumpOnce({ db: d, owner: "t", makeDeps: () => ({}), hooks: concordCodePumpHooks({ env: {} }) });
    assert.equal(runs(d).length, 0);
    assert.equal(getTicket(d, "T1", "u1").status, "OPEN");
    await pumpOnce({ db: d, owner: "t", makeDeps: () => ({}), hooks: concordCodePumpHooks({ env: { CONCORD_CODE_PIPELINE: "1" } }) });
    assert.equal(runs(d).length, 0, "PIPELINE alone is not enough; LANES must be on too");
  });

  test("PIPELINE + LANES on: a real pump tick claims the ticket and starts one code_ticket run", async () => {
    const d = await db();
    const hooks = concordCodePumpHooks({ env: { CONCORD_CODE_PIPELINE: "1", CONCORD_CODE_LANES: "1" } });
    assert.equal(hooks.length, 1);
    await pumpOnce({ db: d, owner: "t", makeDeps: () => ({}), hooks });
    const r = runs(d);
    assert.equal(r.length, 1, "one run per admitted ticket");
    assert.equal(r[0].user_id, "u1");
    const claim = d.prepare("SELECT run_id FROM cc_claims WHERE ticket_id = 'T1'").get();
    assert.equal(claim?.run_id, r[0].id);
  });

  test("server.js passes these hooks to startCockpitPump, loaded so a failure cannot stop the pump", () => {
    const src = fs.readFileSync(path.join(here, "..", "..", "server.js"), "utf8");
    assert.match(src, /import\("\.\/lib\/concord-code\/pump-hooks\.js"\)\)\.concordCodePumpHooks\(\)/);
    assert.match(src, /startCockpitPump\(\{ db, makeDeps: globalThis\.__cockpitMakeDeps, hooks: _ccPumpHooks \}\)/);
  });
});
