// A person's own materials, saved once and used by any of their builds.
// Every value keeps where it came from; a library id is never shadowed.
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { saveMaterial, listMaterials, deleteMaterial, savedMaterialSpecs, checkSavedMaterial } from "../lib/conkay/build/my-materials.js";
import { withSavedMaterials, savedMaterialsText } from "../lib/conkay/build/planner.js";
import { buildFromBrief, saveBuild, loadBuild } from "../lib/conkay/build/index.js";
import { executeToolCall } from "../lib/chat-agent.js";
import { up as migrate518 } from "../migrations/518_conkay_builds.js";
import { up as migrate555 } from "../migrations/555_conkay_saved_materials.js";

const db0 = () => { const db = new Database(":memory:"); migrate518(db); migrate555(db); return db; };
const blend = { label: "USB blend", category: "polymer", source: "stated by the person (shop test bars, Dec 2026)", density: "1240 kg/m3", youngsModulus: "2.1 GPa", yield: "38 MPa", poisson: "0.36" };

test("a saved material keeps each value with its source and reads back in SI", () => {
  const db = db0();
  const r = saveMaterial(db, { userId: "u1", id: "usb-blend", spec: blend });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  const [m] = listMaterials(db, "u1");
  assert.equal(m.id, "usb-blend");
  assert.equal(m.category, "polymer");
  assert.equal(m.values.densityKgM3, 1240);
  assert.equal(m.values.youngsModulusPa, 2.1e9);
  assert.equal(m.values.yieldPa, 38e6);
  assert.match(m.sources.densityKgM3, /stated by the person/);
  assert.equal(m.usable, true);
  assert.deepEqual(listMaterials(db, "someone-else"), [], "one person's materials are theirs alone");
});

test("saving again replaces it; delete removes it", () => {
  const db = db0();
  saveMaterial(db, { userId: "u1", id: "usb-blend", spec: blend });
  const again = saveMaterial(db, { userId: "u1", id: "usb-blend", spec: { ...blend, density: "1180 kg/m3" } });
  assert.equal(again.replaced, true);
  assert.equal(listMaterials(db, "u1")[0].values.densityKgM3, 1180);
  assert.equal(deleteMaterial(db, { userId: "someone-else", id: "usb-blend" }).ok, false, "not someone else's to delete");
  assert.equal(deleteMaterial(db, { userId: "u1", id: "usb-blend" }).ok, true);
  assert.deepEqual(listMaterials(db, "u1"), []);
});

test("refused: a library id, a missing category, a value with no source, an unknown property", () => {
  for (const [id, spec, re] of [
    ["steel-a36", blend, /already a library material/],
    ["A36", blend, /already a library material/],
    ["usb-blend", { ...blend, category: undefined }, /category/],
    ["usb-blend", { ...blend, category: "plastic" }, /not one ConKay knows/],
    ["usb-blend", { category: "polymer", density: "1240 kg/m3" }, /no source/],
    ["usb-blend", { ...blend, hardness: "80 shore" }, /hardness: not a material property/],
    ["usb-blend", { ...blend, density: "heavy" }, /density/],
    ["", blend, /id/],
  ]) {
    const r = checkSavedMaterial(id, spec);
    assert.equal(r.ok, false, `${id} ${JSON.stringify(spec)}`);
    assert.match(r.errors.join(" "), re);
  }
});

test("a plan that names a saved material gets its sourced values; the plan's own definitions and library ids are left alone", () => {
  const saved = { "usb-blend": blend };
  const ir = { nodes: [{ id: "A", material: "usb-blend" }, { id: "B", material: "steel-a36" }] };
  const out = withSavedMaterials(ir, saved);
  assert.deepEqual(out.used, ["usb-blend"]);
  assert.equal(out.ir.materials["usb-blend"].density, "1240 kg/m3");
  assert.equal(out.ir.materials["steel-a36"], undefined);
  const own = { ...ir, materials: { "usb-blend": { category: "polymer", density: { value: "900 kg/m3", source: "the person" } } } };
  assert.equal(withSavedMaterials(own, saved).ir.materials["usb-blend"].density.value, "900 kg/m3", "what the plan defined stays");
  assert.match(savedMaterialsText(saved), /usb-blend \(USB blend\), polymer: density 1240 kg\/m3/);
  assert.equal(savedMaterialsText({}), "");
});

const bar = (material) => ({ design: { id: "bar", name: "test bar" }, nodes: [
  { id: "BAR", kind: "Part", name: "test bar", material, position: { x: 0, y: 0, z: 0 }, geometry: { shape: "box", length: "100 mm", width: "20 mm", height: "10 mm" } }], edges: [] });

test("a build names the saved material by id: the planner is told about it and the build carries its values", async () => {
  const db = db0();
  saveMaterial(db, { userId: "u1", id: "usb-blend", spec: blend });
  let seen = "";
  const chat = async (messages) => { seen = messages.map((m) => m.content).join("\n"); return { ok: true, text: JSON.stringify({ summary: "a test bar", ir: bar("usb-blend"), lookups: [], questions: [], assumptions: [] }) }; };
  const r = await buildFromBrief({ brief: "a 100 x 20 x 10 mm test bar in my USB blend", db, userId: "u1", chat, lookup: null, settle: false });
  assert.equal(r.ok, true, JSON.stringify(r.errors || r.message));
  assert.match(seen, /saved materials[\s\S]*usb-blend \(USB blend\)/);
  assert.equal(r.ir.materials["usb-blend"].density, "1240 kg/m3");
  const id = saveBuild(db, { userId: "u1", brief: "test bar", answers: [], result: r });
  assert.equal(loadBuild(db, id, "u1").plan.ir.materials["usb-blend"].yield, "38 MPa", "the saved build reopens with the values it was checked with");
  // someone else's build can't use it: the same plan is refused as an unknown material
  const other = await buildFromBrief({ brief: "a test bar in usb-blend", db, userId: "u2", chat, lookup: null, settle: false });
  assert.equal(other.ok, false);
});

test("the chat tool lists, saves and deletes; a value with no source is refused with why", async () => {
  const db = db0();
  const ctx = { db, userId: "u1" };
  const run = (params) => executeToolCall(ctx, null, new Map(), { tool: "conkay_materials", params });
  const bad = await run({ action: "save", id: "usb-blend", category: "polymer", values: { density: "1240 kg/m3" } });
  assert.equal(bad.ok, false);
  assert.match(bad.detail.join(" "), /no source/);
  const ok = await run({ action: "save", id: "usb-blend", label: "USB blend", category: "polymer", source: "stated by the person", values: { density: "1240 kg/m3", yield: "38 MPa" } });
  assert.equal(ok.ok, true, ok.error);
  assert.equal(ok.result.saved.values.densityKgM3, 1240);
  const list = await run({ action: "list" });
  assert.deepEqual(list.result.materials.map((m) => m.id), ["usb-blend"]);
  assert.deepEqual(Object.keys(savedMaterialSpecs(db, "u1")), ["usb-blend"]);
  assert.equal((await run({ action: "delete", id: "usb-blend" })).ok, true);
  assert.equal((await run({ action: "explode" })).ok, false);
});
