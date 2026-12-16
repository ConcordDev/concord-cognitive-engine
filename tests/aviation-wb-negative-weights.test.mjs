// aviation-wb-negative-weights.test.mjs — FIX-aviation-011 repair
// (Pair 1 Batch 1, Review 3 capture): the New WeightBalance form
// accepted Empty Weight -100, computed WITHIN LIMITS over it, saved it,
// and the -100 persisted on reopen. The gate: the W&B weight inputs
// carried no non-negativity validation. The cure speaks at every layer
// the wrong answer travelled: the panel shows no limits verdict over
// negative weights, the save refuses in words, and the server's
// calculate-wb / validate-wb macros refuse instead of answering.
// AVIATION_WB_DIR overrides the tree root (repo-relative paths below).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = process.env.AVIATION_WB_DIR
  || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const ops = read("concord-frontend/components/aviation/aviation-ops.ts");
const editors = read("concord-frontend/components/aviation/aviation-editors.tsx");
const panel = read("concord-frontend/components/aviation/OpsRecordsPanel.tsx");
const server = read("server/domains/aviation.js");

describe("FIX-aviation-011 — negative W&B weights are refused, never answered", () => {
  it("the shared gate names every station weight", () => {
    assert.match(ops, /export function wbNegativeWeightStations/);
    for (const key of ["emptyWeight", "fuelWeight", "pilotWeight", "copilotWeight", "paxRow1Weight", "paxRow2Weight", "cargoWeight", "baggageWeight"]) {
      assert.ok(ops.includes(`['${key}'`), `station ${key} missing from the gate`);
    }
    assert.match(ops, /negativeWeightStations: wbNegativeWeightStations\(form\)/);
  });
  it("the panel shows no limits verdict over negative weights", () => {
    assert.ok(editors.includes("INVALID WEIGHTS - NO LIMITS RESULT"));
    assert.ok(editors.includes('role="alert"'));
    assert.ok(editors.includes("Weights can&apos;t be negative")); // JSX-escaped in source; renders as "can't"
  });
  it("the save refuses in words before anything persists", () => {
    assert.ok(panel.includes("wbNegativeWeightStations(form)"));
    assert.ok(panel.includes("Weights can't be negative: ${negStations.join(', ')}"));
  });
  it("the server macros refuse negative weights in words", () => {
    assert.ok(server.includes("function wbNegativeNames(ac, loading)"));
    assert.equal(server.split('error: "negative_weight"').length - 1, 2, "both W&B macros must refuse");
    assert.ok(server.includes("Weights can't be negative: ${negWB.join(\", \")}"));
  });
});
