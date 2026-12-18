// Operations step 5 (dossier B1): saved BOMs with versions, scrap %,
// sub-assemblies and a cost roll-up that follows the one stock store.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerManufacturing from "../domains/manufacturing.js";

const ACTIONS = new Map();
before(() => { registerManufacturing((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn)); });
let saves = 0;
beforeEach(() => {
  saves = 0;
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => { saves += 1; };
});
const A = { actor: { userId: "a" }, userId: "a" };
const B = { actor: { userId: "b" }, userId: "b" };
const call = (ctx, name, params = {}) => ACTIONS.get(`manufacturing.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);

describe("saved BOMs", () => {
  it("two-level BOM rolls up cost with scrap; the sub-assembly is costed through its own BOM", () => {
    call(A, "inventory-upsert", { sku: "OAK-LEG", onHand: 120, unitCost: 3.5 });
    call(A, "inventory-upsert", { sku: "SCREW", onHand: 1000, unitCost: 0.1 });
    // Leg set: 4 legs at 10% scrap = 4.4 x 3.50 = 15.40
    const sub = call(A, "bom-save", { product: "LEG-SET", lines: [{ component: "OAK-LEG", quantity: 4, scrapPct: 10 }] });
    assert.equal(sub.ok, true, JSON.stringify(sub));
    assert.equal(sub.result.costing.unitCost, 15.4);
    // Stool: 1 leg set (15.40) + 8 screws at 0 scrap (0.80) + typed-cost seat 12.25
    const r = call(A, "bom-save", { product: "STOOL", lines: [
      { component: "LEG-SET", quantity: 1 },
      { component: "SCREW", quantity: 8 },
      { component: "SEAT", quantity: 1, unitCost: 12.25 },
    ] });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.costing.unitCost, 28.45);
    const get = call(A, "bom-get", { product: "STOOL" });
    assert.deepEqual(get.result.costing.lines.map((l) => [l.component, l.costSource, l.lineCost]),
      [["LEG-SET", "sub-assembly", 15.4], ["SCREW", "stock", 0.8], ["SEAT", "typed", 12.25]]);
    assert.ok(saves > 0);
  });

  it("version 2 keeps version 1 readable", () => {
    call(A, "bom-save", { product: "P", lines: [{ component: "X", quantity: 2, unitCost: 1 }] });
    call(A, "bom-save", { product: "P", note: "Added Y", lines: [{ component: "X", quantity: 2, unitCost: 1 }, { component: "Y", quantity: 1, unitCost: 5 }] });
    const list = call(A, "bom-list").result.boms;
    assert.equal(list.length, 1);
    assert.equal(list[0].currentVersion, 2);
    assert.equal(list[0].versionCount, 2);
    const v1 = call(A, "bom-get", { product: "P", version: 1 });
    assert.equal(v1.result.costing.unitCost, 2);
    assert.equal(v1.result.lines.length, 1);
    const v2 = call(A, "bom-get", { product: "P" });
    assert.equal(v2.result.costing.unitCost, 7);
    assert.equal(call(A, "bom-get", { product: "P", version: 9 }).ok, false);
  });

  it("explode expands sub-assemblies and includes scrap", () => {
    call(A, "bom-save", { product: "LEG-SET", lines: [{ component: "OAK-LEG", quantity: 4, scrapPct: 10 }] });
    call(A, "bom-save", { product: "STOOL", lines: [{ component: "LEG-SET", quantity: 1 }, { component: "SCREW", quantity: 8 }] });
    const r = call(A, "bom-explode", { product: "STOOL", quantity: 50 });
    const got = Object.fromEntries(r.result.requirements.map((x) => [x.component, x.quantity]));
    assert.equal(got["OAK-LEG"], 220);
    assert.equal(got["SCREW"], 400);
    assert.equal(call(A, "bom-explode", { product: "STOOL", quantity: 0 }).ok, false);
    assert.equal(call(A, "bom-explode", { product: "NOPE", quantity: 1 }).ok, false);
  });

  it("refuses bad lines and loops", () => {
    const bad = (lines) => call(A, "bom-save", { product: "Q", lines });
    assert.equal(bad([]).ok, false);
    assert.equal(bad([{ component: "", quantity: 1 }]).ok, false);
    assert.equal(bad([{ component: "X", quantity: 0 }]).ok, false);
    assert.equal(bad([{ component: "X", quantity: "abc" }]).ok, false);
    assert.equal(bad([{ component: "X", quantity: 1, scrapPct: 95 }]).ok, false);
    assert.equal(bad([{ component: "X", quantity: 1, unitCost: -2 }]).ok, false);
    assert.equal(bad([{ component: "X", quantity: 1 }, { component: "X", quantity: 2 }]).ok, false);
    assert.equal(bad([{ component: "Q", quantity: 1 }]).ok, false, "own component");
    assert.equal(call(A, "bom-save", { product: "", lines: [{ component: "X", quantity: 1 }] }).ok, false);
    call(A, "bom-save", { product: "A1", lines: [{ component: "B1", quantity: 1 }] });
    call(A, "bom-save", { product: "B1", lines: [{ component: "C1", quantity: 1 }] });
    assert.equal(call(A, "bom-save", { product: "C1", lines: [{ component: "A1", quantity: 1 }] }).ok, false, "indirect loop");
  });

  it("CSV import reads the header, names the bad row, and writes nothing on refusal", () => {
    const ok = call(A, "bom-import-csv", { product: "CSVP", csv: "Component,Qty,Scrap %,Unit cost\nBolt,4,5,0.25\n\"Plate, steel\",1,0,3.1\n" });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.equal(ok.result.costing.unitCost, 4.15);
    const bad = call(A, "bom-import-csv", { product: "CSVQ", csv: "Component,Qty\nBolt,four\n" });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /Line 1/);
    assert.equal(call(A, "bom-list").result.boms.some((b) => b.product === "CSVQ"), false);
    assert.equal(call(A, "bom-import-csv", { product: "H", csv: "foo,bar\n1,2\n" }).ok, false);
  });

  it("delete is refused while the product is a sub-assembly elsewhere; accounts are separate", () => {
    call(A, "bom-save", { product: "SUB", lines: [{ component: "X", quantity: 1 }] });
    call(A, "bom-save", { product: "TOP", lines: [{ component: "SUB", quantity: 1 }] });
    assert.equal(call(A, "bom-delete", { product: "SUB" }).ok, false);
    assert.equal(call(A, "bom-delete", { product: "TOP" }).ok, true);
    assert.equal(call(A, "bom-delete", { product: "SUB" }).ok, true);
    call(A, "bom-save", { product: "MINE", lines: [{ component: "X", quantity: 1 }] });
    assert.equal(call(B, "bom-list").result.boms.length, 0);
    assert.equal(call(B, "bom-get", { product: "MINE" }).ok, false);
  });
});
