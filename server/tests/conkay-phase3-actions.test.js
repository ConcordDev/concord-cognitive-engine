// Phase 3 integration: engines/CAM/twin/codecad/tool/physics lens actions.
import test from "node:test";
import assert from "node:assert/strict";
import register from "../domains/conkay-design.js";

const actions = {};
register((_d, name, fn) => { actions[name] = fn; });
const ctx = { actor: { userId: "u1" } };

test("engines.check: honest statuses, plans autoInstall false", async () => {
  const r = await actions["engines.check"](ctx, null, {});
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.result.engines.length, 5);
  for (const e of r.result.engines) assert.ok(["present", "absent", "unverified"].includes(e.status), e.id);
  for (const p of r.result.plans) assert.equal(p.autoInstall, false);
});

test("physics actions: dfm + tolerance + geometry NOT_COMPUTED labelled", async () => {
  const dfm = await actions["physics.dfm"](ctx, null, { wallThickness: "3 mm", minWall: "2 mm", holes: [{ diameter: "10 mm", edgeDistance: "20 mm" }] });
  assert.equal(dfm.ok, true, JSON.stringify(dfm));
  const tol = await actions["physics.tolerance"](ctx, null, { contributors: [{ name: "a", nominal: 10, tol: 0.1 }], spec: { min: 9.8, max: 10.2 }, unit: "mm" });
  assert.equal(tol.ok, true, JSON.stringify(tol));
  const geo = await actions["geometry.descriptor"](ctx, null, { op: "boolean", kind: "union", operands: ["a", "b"] });
  assert.match(JSON.stringify(geo), /NOT_COMPUTED|occ_kernel_op_not_wired|engine_unavailable/);
  assert.equal(geo.ok, false, "NOT_COMPUTED must not be masked as ok:true");
});

test("cam.nest action + bare kerf refused", async () => {
  const job = { sheet: { width: "300 mm", length: "300 mm" }, kerf: "0.2 mm", spacing: "2 mm", parts: [{ ref: "plate", width: "100 mm", length: "50 mm", qty: 4 }] };
  const r = await actions["cam.nest"](ctx, null, job);
  assert.equal(r.ok, true, JSON.stringify(r));
  const bare = await actions["cam.nest"](ctx, null, { ...job, kerf: 0.2 });
  assert.notEqual(bare.result?.status, "PASS");
  assert.equal(bare.ok, false, "cam REFUSED must not be masked as ok:true");
  assert.equal(bare.status, "REFUSED");
});

test("tool authoring: identity is the actor only — spoofed author/approver ignored", async () => {
  const decl = { id: "custom.area2", title: "Area x2", reference: "test fixture", author: "mallory",
    inputs: [{ name: "area", dim: "area", unit: "mm2", required: true }],
    outputs: [{ name: "doubled", dim: "area", unit: "mm2" }],
    expressions: { doubled: "area * 2" } };
  const d = await actions["tool.declare"](ctx, null, decl);
  assert.equal(d.ok, true, JSON.stringify(d));
  assert.equal(d.result.tool.author, "u1", "author is the actor, not p.author");
  // Unapproved tool never runs, even via the action.
  const early = await actions["tool.run"](ctx, null, { id: "custom.area2", values: { area: "10 mm2" } });
  assert.equal(early.ok, false);
  assert.equal(early.status, "NOT_COMPUTED");
  const sub = await actions["tool.review"](ctx, null, { id: "custom.area2", op: "submit", by: "mallory" });
  assert.equal(sub.ok, true, JSON.stringify(sub));
  assert.equal(sub.result.tool.history.at(-1).by, "u1", "submitter is the actor, not p.by");
  const self = await actions["tool.review"](ctx, null, { id: "custom.area2", op: "approve", approver: "u1" });
  assert.equal(self.ok, false);
  // Spoofed approver name does not turn self-approval into approval.
  const spoof = await actions["tool.review"](ctx, null, { id: "custom.area2", op: "approve", approver: "reviewer2", by: "reviewer2" });
  assert.equal(spoof.ok, false, "p.approver/p.by must be ignored; actor u1 is the author");
  // A genuinely different actor approves, whatever the params claim.
  const ok = await actions["tool.review"]({ actor: { userId: "reviewer2" } }, null,
    { id: "custom.area2", op: "approve", approver: "u1" });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ok.result.tool.history.at(-1).by, "reviewer2");
  // tool.run: approved only, actor recorded.
  const ran = await actions["tool.run"](ctx, null, { id: "custom.area2", values: { area: "10 mm2" }, by: "mallory" });
  assert.equal(ran.ok, true, JSON.stringify(ran));
  assert.equal(ran.result.outputs.doubled.value, 20);
  assert.equal(ran.result.runBy, "u1");
  // No actor: governance refuses rather than trusting params.
  const anon = await actions["tool.review"]({}, null, { id: "custom.area2", op: "revoke", by: "reviewer2", note: "x" });
  assert.equal(anon.ok, false);
});

test("codecad.run: expression outputs, stale revision refused", async () => {
  const script = { id: "s1", title: "plate", designId: "d1", revision: 1,
    params: [{ name: "w", unit: "mm", dim: "length", min: 1, max: 500 }],
    outputs: [{ name: "half", unit: "mm", dim: "length", expr: "w / 2" }] };
  const r = await actions["codecad.run"](ctx, null, { script, values: { w: 100 }, currentRevision: 1 });
  assert.equal(r.ok, true, JSON.stringify(r));
  const stale = await actions["codecad.run"](ctx, null, { script, values: { w: 100 }, currentRevision: 2 });
  assert.match(JSON.stringify(stale), /stale|refus|ok":false/);
  assert.equal(stale.ok, false, "nested run ok:false must not be masked as ok:true");
});

test("wrapper unmasks nested refusals; cam.slice rejects object stl", async () => {
  const twin = await actions["twin.evaluate"](ctx, null, {
    points: [{ sensorId: "s", value: 10, unit: "mm", ts: 1 }],
    baselines: { s: { value: "bad", unit: "mm", source: "x" } },
    thresholds: { s: { abs: 1, label: "t" } },
  });
  assert.equal(twin.ok, false, `twin nested invalid masked: ${JSON.stringify(twin).slice(0, 200)}`);
  const slice = await actions["cam.slice"](ctx, null, { stl: { evil: 1 }, units: "mm" });
  assert.equal(slice.ok, false, "object stl must be refused, not coerced");
  assert.match(JSON.stringify(slice), /string or Buffer/);
  const sliceArr = await actions["cam.slice"](ctx, null, { stl: [1, 2, 3], units: "mm" });
  assert.equal(sliceArr.ok, false);
});
