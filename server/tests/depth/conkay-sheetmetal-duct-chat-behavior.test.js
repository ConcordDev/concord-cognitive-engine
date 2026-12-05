// Behavioral: a duct request in ConKay chat (lib/chat-agent.js executeToolCall
// → conkay_design) on the real server. With no shop chart the reply asks for
// it plainly and lists everything else still needed. With the user's saved
// chart and a fully stated request it runs the SM3 takeoff and SM4 shop
// output on that chart and returns the job sheet, its evidence and what to
// confirm, with the same numbers as conkay_sheetmetal.duct-shop-output.
// The chart is a fixture with made-up numbers, not reference data.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { load, lensRun } from "./_harness.js";
import { executeToolCall } from "../../lib/chat-agent.js";

const CHART = {
  name: "Fixture galvanized chat chart",
  material: "galvanized steel",
  units: { thickness: "in", weightPerArea: "lb/ft²" },
  source: { kind: "shop", citation: "fixture: not real data" },
  rows: [{ gauge: "24", thickness: 0.025, weightPerArea: 1.156, minInsideRadius: 0.03, kFactor: 0.44 }],
  ductConstruction: { pressureUnits: "in.wg", rows: [{ shape: "rect", pressureClass: 2, maxSize: 30, gauge: "24", reinforcement: { class: "fixture-B", spacing: 48 } }] },
};
const EXAMPLE = "make me a 24x12 duct with a 90 and a transition to 18 round";
const FULL = "make me a 24x12 duct 10 ft long with a 90 radius elbow, 6 in throat radius, and a 18 in long transition to 18 round. "
  + "2 in. w.g., pittsburgh pocket 0.75 flange 0.25, slip and drive end allowance 0.5, 48x120 sheets";

describe("ConKay chat: a duct request", () => {
  let runMacro, lensActions, STATE, makeCtx;
  const chatCtx = (userId, prompt) => ({ db: STATE.db || null, userPrompt: prompt, actor: { userId, role: "member", internal: false }, log: () => {} });
  const ask = (userId, prompt) => executeToolCall(chatCtx(userId, prompt), runMacro, lensActions, { tool: "conkay_design", params: { text: prompt } });

  before(async () => {
    ({ runMacro, STATE, makeCtx } = await load());
    lensActions = globalThis.__concordLensActions;
  });

  it("with no shop chart: says the galvanized chart is needed, lists the rest, computes nothing", async () => {
    const r = await ask("sm-chat-nochart", EXAMPLE);
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400));
    assert.equal(r.key, "conkay_sheetmetal.duct-takeoff");
    assert.equal(r.result.status, "needs_input");
    assert.equal(r.result.needs[0].field, "chart");
    assert.match(r.result.message, /^No galvanized steel chart is saved for your shop\./);
    const fields = r.result.needs.map((n) => n.field);
    for (const f of ["job.pressureClass", "job.seam", "job.connector", "job.stock", "piece 2 (24x12 90° elbow): elbow style"]) assert.ok(fields.includes(f), f);
    assert.equal(r.result.evidence, undefined);
    assert.match(r.result.instruction, /do not invent values/i);
  });

  it("with the user's chart and every value stated: the job sheet, its evidence and what to confirm", async () => {
    const owner = makeCtx({ user: { id: "sm-chat-owner", role: "member", scopes: ["read", "write"] }, headers: {}, get: () => undefined, ip: "127.0.0.1" });
    const saved = await lensRun("conkay_sheetmetal", "save-table", { params: { table: CHART } }, owner);
    assert.equal(saved.ok, true, JSON.stringify(saved));

    const r = await ask("sm-chat-owner", FULL);
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400));
    const t = r.result;
    assert.equal(t.status, "complete", JSON.stringify(t.needs));
    assert.equal(t.evidence.chart.tableId, saved.result.tableId);
    assert.equal(t.evidence.chart.source.citation, "fixture: not real data");
    assert.match(t.jobSheet.html, /does not certify a design/);
    assert.deepEqual(t.evidence.pieces.map((p) => p.kind), ["rect_straight", "rect_elbow", "rect_round_transition"]);
    assert.ok(t.toConfirm.some((c) => c.item === "pressure class" && c.value === "2 in.wg"));
    assert.ok(t.toConfirm.some((c) => c.item === "seam type"));
    assert.match(t.instruction, /not a certification/);
    assert.match(t.instruction, /save-duct-output/);

    // the same numbers as the lens action on the same request
    const direct = await lensRun("conkay_sheetmetal", "duct-shop-output", { params: { job: t.request.job, pieces: t.request.pieces } }, owner);
    assert.equal(direct.ok, true, JSON.stringify(direct).slice(0, 300));
    assert.deepEqual(t.evidence.totals, direct.result.takeoff.totals);
    assert.equal(t.cutListCsv, direct.result.cutList.csv);
    // 10 ft straight: L-halves 61 + 2·0.5 → along = 120 + 1 = 121
    assert.equal(t.evidence.pieces[0].parts[0].blank.length, 121);
  });

  it("another user's chart is not used: they are asked for their own", async () => {
    const r = await ask("sm-chat-someone-else", FULL);
    assert.equal(r.result.status, "needs_input");
    assert.deepEqual(r.result.needs.map((n) => n.field), ["chart"]);
  });

  it("a beam ask still goes to the structural solver, not the duct takeoff", async () => {
    const r = await ask("sm-chat-owner", "steel cantilever beam 2 m long, 10 kN at the tip, safety factor of 2");
    assert.notEqual(r.key, "conkay_sheetmetal.duct-takeoff");
  });
});
