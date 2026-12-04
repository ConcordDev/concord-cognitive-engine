// FIX-hvac-004 pin (surviving leg): the ask path must be able to run
// hvac.loadCalculation. Every dispatcher hands handlers a virtual artifact
// ({ id: null, domain, type: "domain_action", data: <input>, meta: {} }) —
// except the MCP execution bridge (the chat ask path), which passed null.
// loadCalculation reads artifact.data, so through the ask it threw a
// TypeError, the dispatch turned it into invalid_input/type_error, and the
// ask returned the no-answer fallback. invokeLensHandler now synthesizes
// the standard virtual artifact when a caller passes none.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { invokeLensHandler } from "../lib/lens-action-dispatch.js";
import registerHVACActions from "../domains/hvac.js";

const handlers = new Map();
registerHVACActions((d, a, h) => handlers.set(`${d}.${a}`, h));
const ctx = { actor: { userId: "hvac004-pin" } };
const INPUT = { squareFootage: 2000, stories: 2, insulation: "good", climate: "hot-humid" };

describe("hvac-004: loadCalculation through the ask-path dispatch shape", () => {
  test("a null artifact is synthesized into the standard virtual artifact", async () => {
    let seen = null;
    const probe = (c, artifact, input) => { seen = artifact; return { ok: true, input }; };
    const r = await invokeLensHandler(probe, ctx, null, INPUT, null);
    assert.equal(r.ok, true);
    assert.equal(seen.type, "domain_action");
    assert.deepEqual(seen.data, INPUT);
  });

  test("a real artifact passes through untouched", async () => {
    const art = { id: "x", domain: "hvac", type: "domain_action", data: { a: 1 }, meta: {} };
    let seen = null;
    await invokeLensHandler((c, artifact) => { seen = artifact; return { ok: true }; }, ctx, art, INPUT, null);
    assert.equal(seen, art);
  });

  test("loadCalculation answers through the null-artifact (ask) shape", async () => {
    const h = handlers.get("hvac.loadCalculation");
    assert.ok(h, "the action must be registered");
    const r = await invokeLensHandler(h, ctx, null, INPUT, null);
    assert.equal(r.ok, true, JSON.stringify(r));
    // 2000sf * 25 * 0.9 (good) * 1.25 (humid) * 1.1 (2 stories) = 61,875 required;
    // heating = round(61875 * 0.85) = 52,594 (not cold), cooling = 61,875.
    assert.equal(r.result.requiredBTU, 61875);
    assert.equal(r.result.coolingBTU, 61875);
    assert.equal(r.result.heatingBTU, 52594);
    assert.equal(r.result.squareFootage, 2000);
  });

  test("loadCalculation still answers through the lens-run shape (artifact.data)", async () => {
    const h = handlers.get("hvac.loadCalculation");
    const art = { id: null, domain: "hvac", type: "domain_action", data: INPUT, meta: {} };
    const r = await invokeLensHandler(h, ctx, art, INPUT, null);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.requiredBTU, 61875);
  });
});
