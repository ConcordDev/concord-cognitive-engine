// Behavioral: the saved-chart sheet-metal actions (my-tables, gauge,
// check-radius, and the duct takeoff that reads the same store) run from
// outside the lens: through the MCP execution bridge and through chat's
// run_lens_action. Neither context has ctx.macro.run; both carry
// ctx.runMacro and the caller as ctx.actor. Each call must read the
// caller's own charts and nobody else's.
// The chart is a fixture with made-up numbers, not reference data.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { load, lensRun } from "./_harness.js";
import { runLensActionMcp } from "../../lib/mcp-execution-bridge.js";
import { executeToolCall } from "../../lib/chat-agent.js";

const CHART = {
  name: "Fixture galvanized bridge chart",
  material: "galvanized steel",
  units: { thickness: "in", weightPerArea: "lb/ft²" },
  source: { kind: "shop", citation: "fixture: not real data" },
  rows: [{ gauge: "24", thickness: 0.025, weightPerArea: 1.156, minInsideRadius: 0.03, kFactor: 0.44 }],
  ductConstruction: { pressureUnits: "in.wg", rows: [{ shape: "rect", pressureClass: 2, maxSize: 30, gauge: "24", reinforcement: { class: "fixture-B", spacing: 48 } }] },
};
const OWNER = "sm-bridge-owner";
const OTHER = "sm-bridge-other";

describe("sheet-metal chart actions outside the lens", () => {
  let runMacro, STATE, makeCtx, lensActions, tableId;
  const viaMcp = (userId, action, params) => runLensActionMcp(STATE.db || null, { domain: "conkay_sheetmetal", action, params }, STATE, { actor: { userId, id: userId, role: "member" }, lensActions, runMacro });
  const viaChat = (userId, action, params) => executeToolCall(
    { db: STATE.db || null, actor: { userId, role: "member", internal: false }, log: () => {} },
    runMacro, lensActions, { tool: "run_lens_action", params: { domain: "conkay_sheetmetal", action, params } });

  before(async () => {
    ({ runMacro, STATE, makeCtx } = await load());
    lensActions = globalThis.__concordLensActions;
    const owner = makeCtx({ user: { id: OWNER, role: "member", scopes: ["read", "write"] }, headers: {}, get: () => undefined, ip: "127.0.0.1" });
    const saved = await lensRun("conkay_sheetmetal", "save-table", { params: { table: CHART } }, owner);
    assert.equal(saved.ok, true, JSON.stringify(saved));
    tableId = saved.result.tableId;
  });

  it("MCP: my-tables lists the caller's chart, and only theirs", async () => {
    const mine = await viaMcp(OWNER, "my-tables", { material: "galvanized" });
    assert.equal(mine.ok, true, JSON.stringify(mine).slice(0, 300));
    assert.deepEqual(mine.result.result.tables.map((t) => t.tableId), [tableId]);
    const theirs = await viaMcp(OTHER, "my-tables", { material: "galvanized" });
    assert.equal(theirs.ok, true, JSON.stringify(theirs).slice(0, 300));
    assert.deepEqual(theirs.result.result.tables, []);
  });

  it("MCP: gauge and check-radius read the saved chart by id for its owner", async () => {
    const g = await viaMcp(OWNER, "gauge", { tableId, gauge: "24" });
    assert.equal(g.ok, true, JSON.stringify(g).slice(0, 300));
    assert.equal(g.result.result.results.thickness, 0.025);
    const c = await viaMcp(OWNER, "check-radius", { tableId, gauge: "24", insideRadius: 0.02 });
    assert.equal(c.ok, true, JSON.stringify(c).slice(0, 300));
    assert.equal(c.result.result.results.radiusCheck, "below_table_minimum");
  });

  it("MCP: another user cannot read the owner's chart by id", async () => {
    const g = await viaMcp(OTHER, "gauge", { tableId, gauge: "24" });
    assert.equal(g.ok, false);
    assert.equal(g.result.error, "table_not_found");
  });

  it("chat run_lens_action: gauge and the duct takeoff run as the caller", async () => {
    const g = await viaChat(OWNER, "gauge", { tableId, gauge: "24" });
    assert.equal(g.ok, true, JSON.stringify(g).slice(0, 300));
    assert.equal(g.result.result.results.weightPerArea.value, 1.156);
    const job = { units: "in", pressureClass: 2, seam: { type: "pittsburgh", pocket: 0.75, flange: 0.25 }, connector: { type: "slip_drive", endAllowance: 0.5 }, stock: { width: 48, length: 120 } };
    const t = await viaChat(OWNER, "duct-takeoff", { job, pieces: [{ kind: "rect_straight", width: 24, height: 12, length: 60 }] });
    assert.equal(t.ok, true, JSON.stringify(t).slice(0, 300));
    assert.equal(t.result.result.status, "complete", JSON.stringify(t.result.result.needs));
    assert.equal(t.result.result.chart.tableId, tableId);
    const other = await viaChat(OTHER, "duct-takeoff", { job, pieces: [{ kind: "rect_straight", width: 24, height: 12, length: 60 }] });
    assert.equal(other.result.result.status, "needs_input");
    assert.match(other.result.result.message, /^No galvanized steel chart is saved for your shop\./);
  });
});
