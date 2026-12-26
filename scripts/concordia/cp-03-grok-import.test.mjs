// CP-03 pin: honest not-found inventory on this machine + importer
// schema/counts proven on labelled TEST fixtures (temp dir, not canon).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { inventorySlices, validateSlice, SLICE_HOMES } from "./grok-import.mjs";
describe("CP-03 Grok slice inventory + import", () => {
  it("24 slice homes mapped; missing dir reports 0/24 honestly", () => {
    assert.equal(Object.keys(SLICE_HOMES).length, 24);
    const inv = inventorySlices(path.join(os.tmpdir(), "grok-slices-absent-TEST"));
    assert.equal(inv.exists, false);
    assert.equal(inv.found.length, 0);
    assert.equal(inv.missing.length, 24);
    assert.deepEqual(inv.totals, { creatures: 0, quests: 0, npcs: 0, politics: 0 });
  });
  it("TEST fixtures parse with per-slice counts; bad entries named", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "grok-TEST-"));
    fs.writeFileSync(path.join(dir, "S03.json"), JSON.stringify({
      slice: "S03", creatures: [{ id: "TEST_wolf" }, { name: "TEST_drake" }],
      quests: [{ id: "TEST_q1" }], npcs: [], politics: [{ id: "TEST_p1" }] }));
    fs.writeFileSync(path.join(dir, "S04.json"), JSON.stringify({
      creatures: [{ noId: true }], bogusCategory: [] }));
    const inv = inventorySlices(dir);
    assert.equal(inv.found.length, 2); assert.equal(inv.missing.length, 22);
    const s03 = inv.found.find((s) => s.id === "S03");
    assert.equal(s03.ok, true); assert.equal(s03.land, "fantasy");
    assert.deepEqual(s03.counts, { creatures: 2, quests: 1, npcs: 0, politics: 1 });
    const s04 = inv.found.find((s) => s.id === "S04");
    assert.equal(s04.ok, false);
    assert.ok(s04.errors.some((e) => e.includes("creatures[0]")));
    assert.ok(s04.errors.some((e) => e.includes("bogusCategory")));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  it("non-object slice refused", () => {
    assert.equal(validateSlice("S01", [1, 2]).ok, false);
    assert.equal(validateSlice("S01", null).ok, false);
  });
});
