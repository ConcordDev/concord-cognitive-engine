// The cockpit executor refuses every step of a `code_ticket` run that has no
// tier gate injected (executor.js runTool). server.js's deps factory now
// injects tierGateForRun(run), so a lane run is held to its tier's tool menu
// and path deny list instead of being refused outright, and every other run
// is untouched.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { tierGateForRun } from "../../lib/concord-code/tier-policy.js";
import { runTool } from "../../lib/cockpit/executor.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const laneRun = (tier) => ({ id: "run_1", surface: "code_ticket", lensContext: JSON.stringify({ ccTicketId: "T-1", ccBatchId: "ccb_1", tier }), budget: {} });

test("a lane run gets its tier's gate: menu tools pass, others and denied paths are refused", () => {
  const cheap = tierGateForRun(laneRun("CHEAP"));
  assert.equal(typeof cheap, "function");
  assert.deepEqual(cheap({ tool: "read_file", args: { path: "src/a.js" } }), { ok: true });
  assert.equal(cheap({ tool: "run_typecheck", args: {} }).ok, false, "MID tool refused at CHEAP");
  assert.equal(cheap({ tool: "read_file", args: { path: ".env" } }).errorClass, "scope_denied");
  const strong = tierGateForRun(laneRun("STRONG"));
  assert.deepEqual(strong({ tool: "request_device_suite", args: {} }), { ok: true });
  assert.equal(strong({ tool: "bash", args: {} }).ok, false);
});

test("a lane run with no or an unknown tier fails closed", () => {
  for (const run of [laneRun("ULTRA"), { surface: "code_ticket", lensContext: null }, { surface: "code_ticket", lensContext: "{not json" }]) {
    const g = tierGateForRun(run);
    assert.equal(typeof g, "function");
    assert.equal(g({ tool: "read_file", args: {} }).ok, false);
  }
});

test("any other run gets no gate", () => {
  assert.equal(tierGateForRun({ surface: "chat", lensContext: JSON.stringify({ tier: "STRONG" }) }), undefined);
  assert.equal(tierGateForRun(null), undefined);
});

test("in the executor: without the gate a lane step is refused as having no tier policy; with it, the tier decides", async () => {
  const run = laneRun("CHEAP");
  const call = { tool: "read_file", args: { path: "src/a.js" } };
  const getSpec = () => null; // the tool is not registered: past the gate it is unknown, which is the honest next refusal
  const without = await runTool({ db: null, run, step: { id: "s1" }, call, deps: { exec: async () => ({}), getSpec } });
  assert.equal(without.errorClass, "disabled_tool");
  assert.match(without.error, /no tier policy/);
  const withGate = await runTool({ db: null, run, step: { id: "s1" }, call, deps: { exec: async () => ({}), getSpec, tierGate: tierGateForRun(run) } });
  assert.equal(withGate.errorClass, "unknown_tool", "the gate let it through; the tool itself is not registered yet");
  const refused = await runTool({ db: null, run, step: { id: "s1" }, call: { tool: "run_typecheck", args: {} }, deps: { exec: async () => ({}), getSpec, tierGate: tierGateForRun(run) } });
  assert.equal(refused.errorClass, "disabled_tool");
  assert.match(refused.error, /not available at this tier/);
});

test("server.js injects the gate into the shared cockpit deps factory", () => {
  const src = fs.readFileSync(path.join(here, "../../server.js"), "utf8");
  const start = src.indexOf("globalThis.__cockpitMakeDeps = (run) => ({");
  assert.ok(start > 0, "deps factory present");
  const block = src.slice(start, src.indexOf("});", start));
  assert.match(block, /tierGate: _ccTierGateForRun\(run\)/);
  assert.match(src, /const \{ tierGateForRun: _ccTierGateForRun \} = await import\("\.\/lib\/concord-code\/tier-policy\.js"\);/);
});
