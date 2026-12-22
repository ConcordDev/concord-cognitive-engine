// ConKay Phase 3 lane B pins: digital twin (twin.js), Code+CAD safe
// expressions + script DTU (codecad.js), governed tool-authoring
// (toolauthoring.js). Adversarial cases are the point: unapproved
// tools never run, expressions never execute code, stale bindings and
// out-of-envelope values are refused, drift needs a labelled threshold.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validateTelemetryPoints, createTwin, detectDrift, driftResponse, evaluateTwin,
} from "../lib/conkay/phase3/twin.js";
import {
  parseExpression, evaluateExpression, createScriptDtu, checkBinding,
  runScript, firmwareSkeleton, canonicalStringify, sha256Hex,
} from "../lib/conkay/phase3/codecad.js";
import { declareTool, createToolRegistry, validatePlug } from "../lib/conkay/phase3/toolauthoring.js";

const T0 = Date.parse("2026-12-21T00:00:00Z");
const pt = (sensorId, value, unit = "mm", ts = T0, quality) =>
  ({ sensorId, value, unit, ts, ...(quality ? { quality } : {}) });

// ---------------------------------------------------------------- twin ---

test("telemetry validation: shape, quality, timestamp, all-or-nothing", () => {
  const ok = validateTelemetryPoints([pt("deflection", 1.2), pt("temp", 40, "°C", "2026-12-21T01:00:00Z")]);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ok.unitBySensor.deflection, "mm");

  for (const bad of [
    [{ value: 1, unit: "mm", ts: T0 }],                       // no sensor
    [pt("s", 1, "")],                                          // no unit
    [pt("s", Number.NaN)],                                     // non-finite
    [pt("s", 1, "mm", "not a date")],                          // bad ts
    [pt("s", 1, "mm", T0, "great")],                           // bad quality
    [pt("s", 1), pt("s", 2, "in")],                            // mixed units in batch
    [],                                                        // empty
  ]) {
    assert.equal(validateTelemetryPoints(bad).ok, false, JSON.stringify(bad));
  }
  // Unit fixed by earlier series refuses a later different unit.
  const clash = validateTelemetryPoints([pt("s", 1, "in")], { knownUnits: { s: "mm" } });
  assert.equal(clash.ok, false);
  assert.match(clash.message, /unit is fixed as mm/);
});

test("in-memory twin: ingest/query/latest, unit fixed across batches, seam labelled", () => {
  const twin = createTwin({ designId: "design-1" });
  const r = twin.ingest([pt("deflection", 1.0, "mm", T0), pt("deflection", 1.4, "mm", T0 + 60000)]);
  assert.equal(r.ok, true);
  assert.equal(r.persistence, "in-memory");
  assert.match(r.seam, /migration 541/);
  assert.equal(twin.ingest([pt("deflection", 0.05, "in", T0 + 120000)]).ok, false);
  assert.equal(twin.query({ sensorId: "deflection" }).points.length, 2);
  assert.equal(twin.latest().latest[0].value, 1.4);
  assert.deepEqual(twin.sensors().map((s) => [s.sensorId, s.unit, s.count]), [["deflection", "mm", 2]]);
});

const baseline = { deflection: { value: 1.0, unit: "mm", source: "commissioning test 2026-12-01" } };
const threshold = { deflection: { pct: 20, label: "maintenance manual §4.2 alert limit" } };

test("drift: within labelled threshold OK, beyond it DRIFT with margin", () => {
  const ok = detectDrift({ points: [pt("deflection", 1.1)], baselines: baseline, thresholds: threshold });
  assert.equal(ok.verdict, "OK");
  assert.ok(Math.abs(ok.sensors[0].deltaPct - 10) < 1e-9);

  const drift = detectDrift({ points: [pt("deflection", 1.0), pt("deflection", 1.5, "mm", T0 + 1)], baselines: baseline, thresholds: threshold });
  assert.equal(drift.verdict, "DRIFT");
  const s = drift.sensors[0];
  assert.equal(s.observed.value, 1.5);
  assert.ok(Math.abs(s.threshold.governingLimit - 0.2) < 1e-9); // 20% of 1.0
  assert.ok(s.margin < 0);
  assert.match(s.note, /maintenance manual/);
});

test("drift refusals: unlabelled threshold, unsourced baseline, unit mismatch, bad-only points", () => {
  assert.equal(detectDrift({ points: [pt("deflection", 2)], baselines: baseline,
    thresholds: { deflection: { pct: 20 } } }).ok, false); // no label
  assert.equal(detectDrift({ points: [pt("deflection", 2)],
    baselines: { deflection: { value: 1, unit: "mm" } }, thresholds: threshold }).ok, false); // no source
  const mismatch = detectDrift({ points: [pt("deflection", 0.06, "in")], baselines: baseline, thresholds: threshold });
  assert.equal(mismatch.sensors[0].status, "NOT_COMPUTED");
  assert.match(mismatch.sensors[0].reason, /across units/);
  const badOnly = detectDrift({ points: [pt("deflection", 9, "mm", T0, "bad")], baselines: baseline, thresholds: threshold });
  assert.equal(badOnly.sensors[0].status, "NOT_COMPUTED");
  assert.equal(badOnly.sensors[0].excludedBad, 1);
  // A sensor with points but no baseline is not judged, not "OK".
  const unjudged = detectDrift({ points: [pt("mystery", 1)], baselines: baseline, thresholds: threshold });
  assert.equal(unjudged.sensors.find((s) => s.sensorId === "mystery").status, "NOT_COMPUTED");
});

test("drift response: compose re-run trigger with sourced substitution + NCR shape", () => {
  const drift = detectDrift({ points: [pt("deflection", 1.5)], baselines: baseline, thresholds: threshold });
  const chainSteps = [{ id: "bend", check: "structural.plate-bending",
    inputs: { load: "500 N", span: "100 mm", width: "100 mm", thickness: "10 mm" } }];
  const r = driftResponse(drift, {
    designId: "design-1", revision: 3, chainSteps,
    sensorBindings: { deflection: { step: "bend", port: "span" } },
    now: "2026-12-21T12:00:00Z",
  });
  assert.equal(r.ok, true);
  assert.equal(r.trigger.kind, "compose-rerun");
  assert.match(r.trigger.executeVia, /runChain/);
  assert.deepEqual(r.trigger.substitutions, [{ sensorId: "deflection", step: "bend", port: "span" }]);
  const sub = r.trigger.steps[0].inputs.span;
  assert.equal(sub.value, 1.5);
  assert.equal(sub.unit, "mm");
  assert.match(sub.source, /twin drift: sensor deflection/);
  assert.equal(chainSteps[0].inputs.span, "100 mm"); // caller's steps untouched
  assert.equal(r.ncrs.length, 1);
  const ncr = r.ncrs[0];
  assert.match(ncr.id, /^ncr_[0-9a-f]{16}$/);
  assert.equal(ncr.type, "nonconformance");
  assert.equal(ncr.status, "open");
  assert.equal(ncr.severity, "major"); // delta 0.5 > 2 × limit 0.2
  assert.match(ncr.disposition, /named human/);
  // No drift → no trigger, no NCR.
  const calm = driftResponse(
    detectDrift({ points: [pt("deflection", 1.05)], baselines: baseline, thresholds: threshold }),
    { designId: "design-1" });
  assert.equal(calm.trigger, null);
  assert.deepEqual(calm.ncrs, []);
  // Drift without bound steps: trigger records the debt, steps null.
  const unbound = driftResponse(drift, { designId: "design-1" });
  assert.equal(unbound.trigger.steps, null);
  assert.match(unbound.trigger.note, /no chain steps bound/);
});

test("evaluateTwin end-to-end", () => {
  const twin = createTwin({ designId: "d2" });
  twin.ingest([pt("deflection", 1.0, "mm", T0), pt("deflection", 1.6, "mm", T0 + 1000)]);
  const r = evaluateTwin(twin, { baselines: baseline, thresholds: threshold, revision: 1 });
  assert.equal(r.ok, true);
  assert.equal(r.drift.verdict, "DRIFT");
  assert.equal(r.response.ncrs.length, 1);
});

// ------------------------------------------------------------- codecad ---

test("safe evaluator: arithmetic, precedence, right-assoc power, params", () => {
  assert.equal(evaluateExpression("2 + 3 * 4", {}).value, 14);
  assert.equal(evaluateExpression("(2 + 3) * 4", {}).value, 20);
  assert.equal(evaluateExpression("2 ^ 3 ^ 2", {}).value, 512);
  assert.equal(evaluateExpression("-x + 10 % 3", { x: 5 }).value, -4);
  assert.equal(evaluateExpression("length * width / 2", { length: 200, width: 100 }).value, 10000);
  assert.deepEqual(parseExpression("a + b * a").identifiers.sort(), ["a", "b"]);
});

test("safe evaluator refuses code: calls, unknown ids, property access, strings, assignment", () => {
  for (const expr of [
    "sqrt(4)", "process.exit(1)", "x.constructor", "x[0]", "'a' + x",
    "x = 1", "x; y", "x && y", "x ? 1 : 2", "`x`", "new Foo()",
    "unknown_param + 1", "eval", "1 / 0", "0 / 0", "x +", "((x)",
  ]) {
    const r = evaluateExpression(expr, { x: 2, y: 3 });
    assert.equal(r.ok, false, expr);
    assert.equal(r.error, "expression_refused", expr);
  }
  assert.match(evaluateExpression("sqrt(4)", {}).message, /function call/);
  assert.match(evaluateExpression("nope + 1", {}).message, /unknown parameter "nope"/);
});

const scriptDecl = {
  id: "bracket-script", title: "Bracket plate", designId: "design-1", revision: 3,
  params: [
    { name: "length", unit: "mm", dim: "length", min: 50, max: 400 },
    { name: "width", unit: "mm", dim: "length", min: 20, max: 200 },
    { name: "thickness", unit: "mm", dim: "length", min: 2, max: 25, default: 10, defaultSource: "standard plate stock" },
  ],
  outputs: [
    { name: "area", unit: "mm^2", dim: "area", expr: "length * width" },
    { name: "volume", unit: "mm^3", dim: "volume", expr: "length * width * thickness", max: 1000000 },
  ],
};

test("script DTU: declaration validation (envelope, units, undeclared params)", () => {
  const ok = createScriptDtu(scriptDecl);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.match(ok.dtu.binding.hash, /^[0-9a-f]{64}$/);
  assert.equal(createScriptDtu({ ...scriptDecl, params: [{ name: "length", unit: "mm", dim: "length" }] }).ok, false); // no envelope
  assert.equal(createScriptDtu({ ...scriptDecl, params: [{ name: "length", unit: "kg", dim: "length", min: 1, max: 2 }] }).ok, false); // unit/dim mismatch
  assert.equal(createScriptDtu({ ...scriptDecl, outputs: [{ name: "a", unit: "mm", dim: "length", expr: "length + ghost" }] }).ok, false);
  assert.equal(createScriptDtu({ ...scriptDecl, outputs: [{ name: "a", unit: "mm", dim: "length", expr: "sqrt(length)" }] }).ok, false);
});

test("script DTU run: envelope enforced, labelled default recorded, outputs sane", () => {
  const { dtu } = createScriptDtu(scriptDecl);
  const r = runScript(dtu, { values: { length: 200, width: 100 }, currentRevision: 3 });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.outputs.area.value, 20000);
  assert.equal(r.outputs.volume.value, 200000); // thickness default 10
  assert.ok(Math.abs(r.outputs.volume.si - 2e-4) < 1e-12);
  assert.match(r.params.find((p) => p.param === "thickness").from, /default: standard plate stock/);

  assert.match(runScript(dtu, { values: { length: 500, width: 100 }, currentRevision: 3 }).message, /outside its safety envelope/);
  assert.match(runScript(dtu, { values: { width: 100 }, currentRevision: 3 }).message, /missing parameter length/);
  assert.match(runScript(dtu, { values: { length: 200, width: 100, extra: 1 }, currentRevision: 3 }).message, /unknown parameter/);
  // Output range: max volume bust refused.
  const bust = runScript(dtu, { values: { length: 400, width: 200, thickness: 25 }, currentRevision: 3 });
  assert.equal(bust.ok, false);
  assert.match(bust.message, /above its declared maximum/);
});

test("script DTU binding: stale on revision move and digest change, run refused", () => {
  const digest = "a".repeat(64);
  const { dtu } = createScriptDtu({ ...scriptDecl, designDigest: digest });
  assert.equal(checkBinding(dtu, { revision: 3, designDigest: digest }).stale, false);
  assert.equal(checkBinding(dtu, { revision: 4, designDigest: digest }).stale, true);
  assert.equal(checkBinding(dtu, { revision: 3, designDigest: "b".repeat(64) }).stale, true);
  const stale = runScript(dtu, { values: { length: 200, width: 100 }, currentRevision: 4 });
  assert.equal(stale.ok, false);
  assert.equal(stale.error, "stale_binding");
});

test("firmware skeleton is labelled not-flashable with envelopes and TODOs", () => {
  const { dtu } = createScriptDtu(scriptDecl);
  const fw = firmwareSkeleton(dtu, { target: "STM32 (stated)" });
  assert.equal(fw.ok, true);
  assert.equal(fw.flashable, false);
  assert.match(fw.label, /NOT FLASHABLE/);
  assert.match(fw.text, /NOT FLASHABLE/);
  assert.match(fw.text, /PARAM_LENGTH_MAX = 400/);
  assert.match(fw.text, /TODO\(human\)/);
});

// -------------------------------------------------------- tool authoring ---

const toolDecl = {
  id: "custom.plate-area", title: "Plate area", author: "ada",
  reference: "geometry: A = L·W (any textbook)",
  inputs: [
    { name: "length", dim: "length", unit: "mm" },
    { name: "width", dim: "length", unit: "mm" },
  ],
  outputs: [{ name: "area", dim: "area", unit: "mm^2" }],
  expressions: { area: "length * width" },
};

test("tool declaration validation: namespace, reference, ports, expressions", () => {
  assert.equal(declareTool(toolDecl).ok, true);
  assert.equal(declareTool({ ...toolDecl, id: "plate-area" }).ok, false); // unnamespaced
  assert.equal(declareTool({ ...toolDecl, reference: "" }).ok, false);
  assert.equal(declareTool({ ...toolDecl, inputs: [{ name: "length", dim: "length", unit: "kg" }] }).ok, false);
  assert.equal(declareTool({ ...toolDecl, expressions: { area: "length * ghost" } }).ok, false);
  assert.equal(declareTool({ ...toolDecl, expressions: { area: "length * width", extra: "length" } }).ok, false);
  assert.equal(declareTool({ ...toolDecl, expressions: {} }).ok, false);
});

test("governance: unapproved never runs; approval needs a second named human", () => {
  const reg = createToolRegistry();
  assert.equal(reg.declare(toolDecl).ok, true);
  // Draft: refused, expression not evaluated.
  let r = reg.run("custom.plate-area", { values: { length: "200 mm", width: "100 mm" } });
  assert.equal(r.status, "NOT_COMPUTED");
  assert.match(r.reason, /tool_not_approved.*draft/);
  // Approve from draft (not in review) refused; self-approval refused.
  assert.equal(reg.approve("custom.plate-area", { approver: "grace" }).ok, false);
  assert.equal(reg.submitForReview("custom.plate-area").ok, true);
  r = reg.run("custom.plate-area", { values: { length: "200 mm", width: "100 mm" } });
  assert.equal(r.status, "NOT_COMPUTED");
  assert.match(r.reason, /in_review/);
  assert.equal(reg.approve("custom.plate-area", { approver: "ada" }).ok, false); // author
  assert.equal(reg.approve("custom.plate-area", {}).ok, false); // unnamed
  assert.equal(reg.approve("custom.plate-area", { approver: "grace", note: "checked vs textbook" }).ok, true);

  r = reg.run("custom.plate-area", { values: { length: "200 mm", width: "10 cm" } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.outputs.area.value, 20000); // mm^2, unit-converted input
  assert.ok(Math.abs(r.outputs.area.si - 0.02) < 1e-12);
  // Bare number for a dimensioned port refused; wrong dim refused.
  assert.equal(reg.run("custom.plate-area", { values: { length: 200, width: "100 mm" } }).ok, false);
  assert.equal(reg.run("custom.plate-area", { values: { length: "200 kg", width: "100 mm" } }).ok, false);
  assert.equal(reg.run("custom.nope", { values: {} }).status, "NOT_COMPUTED");
});

test("revocation stops a running tool immediately, including via compose check", () => {
  const reg = createToolRegistry();
  reg.declare(toolDecl);
  reg.submitForReview("custom.plate-area");
  reg.approve("custom.plate-area", { approver: "grace" });
  const check = reg.toCheck("custom.plate-area");
  assert.deepEqual(check.inputs.map((p) => [p.name, p.dim, p.unit]),
    [["length", "length", "mm"], ["width", "length", "mm"]]);
  // Compose convention: SI in, SI out.
  const ran = check.run({ length: 0.2, width: 0.1 });
  assert.ok(Math.abs(ran.outputs.area - 0.02) < 1e-12, JSON.stringify(ran));

  assert.equal(reg.revoke("custom.plate-area", { by: "grace", note: "wrong reference" }).ok, true);
  assert.equal(reg.run("custom.plate-area", { values: { length: "200 mm", width: "100 mm" } }).status, "NOT_COMPUTED");
  const after = check.run({ length: 0.2, width: 0.1 });
  assert.match(after.notComputed, /tool_not_approved/);
});

test("versioning: revision is a fresh draft; approval supersedes; rejection needs a reason", () => {
  const reg = createToolRegistry();
  reg.declare(toolDecl);
  reg.submitForReview("custom.plate-area");
  assert.equal(reg.reject("custom.plate-area", { by: "grace" }).ok, false); // no note
  assert.equal(reg.reject("custom.plate-area", { by: "grace", note: "cite a real reference" }).ok, true);
  assert.equal(reg.run("custom.plate-area", { values: { length: "1 mm", width: "1 mm" } }).status, "NOT_COMPUTED");

  const v2 = reg.revise("custom.plate-area", { ...toolDecl, reference: "Shigley, plate geometry table" });
  assert.equal(v2.ok, true);
  assert.equal(v2.tool.version, 2);
  assert.equal(v2.tool.state, "draft"); // never approved by inheritance
  reg.submitForReview("custom.plate-area");
  reg.approve("custom.plate-area", { approver: "grace" });
  assert.equal(reg.run("custom.plate-area", { values: { length: "10 mm", width: "10 mm" } }).outputs.area.value, 100);
  assert.equal(reg.get("custom.plate-area", 1).tool.state, "rejected");
  assert.ok(reg.get("custom.plate-area").tool.history.length >= 3);
  assert.match(reg.list().seam, /in-memory/);
});

test("plug validation mirrors compose: dimension match or refusal", () => {
  const { tool } = declareTool(toolDecl);
  assert.equal(validatePlug(tool, "area", { name: "area", dim: "area", unit: "m2" }).ok, true);
  const bad = validatePlug(tool, "area", { name: "load", dim: "force", unit: "N" });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /incompatible plug/);
});

// ------------------------------------------------- adversarial pins ---

test("drift: pct-only threshold on zero baseline is NOT_COMPUTED, never OK", () => {
  const zeroBase = { deflection: { value: 0, unit: "mm", source: "zeroed at commissioning" } };
  const pctOnly = { deflection: { pct: 20, label: "maintenance manual §4.2 alert limit" } };
  // 99999 against a pct-of-zero limit previously read OK, governingLimit null.
  const r = detectDrift({ points: [pt("deflection", 99999)], baselines: zeroBase, thresholds: pctOnly });
  assert.equal(r.ok, true);
  assert.equal(r.verdict, "NOT_COMPUTED");
  assert.equal(r.sensors[0].status, "NOT_COMPUTED");
  assert.equal(r.sensors[0].threshold.governingLimit, null);
  assert.match(r.sensors[0].reason, /pct-only threshold.*zero baseline/);
  // Even a zero reading is not judged OK by a limit that governs nothing.
  const calm = detectDrift({ points: [pt("deflection", 0)], baselines: zeroBase, thresholds: pctOnly });
  assert.equal(calm.sensors[0].status, "NOT_COMPUTED");
  // An abs limit alongside pct on a zero baseline does govern.
  const withAbs = detectDrift({
    points: [pt("deflection", 0.05)], baselines: zeroBase,
    thresholds: { deflection: { abs: 0.1, pct: 20, label: "manual §4.2" } },
  });
  assert.equal(withAbs.sensors[0].status, "OK");
  assert.equal(withAbs.sensors[0].threshold.governingLimit, 0.1);
  const withAbsDrift = detectDrift({
    points: [pt("deflection", 99999)], baselines: zeroBase,
    thresholds: { deflection: { abs: 0.1, pct: 20, label: "manual §4.2" } },
  });
  assert.equal(withAbsDrift.sensors[0].status, "DRIFT");
});

test("drift: reading age is labelled; maxAgeMs makes stale readings NOT_COMPUTED", () => {
  const now = T0 + 3600000; // reading at T0 is 1 h old
  const labelled = detectDrift({ points: [pt("deflection", 1.1)], baselines: baseline, thresholds: threshold, now });
  assert.equal(labelled.sensors[0].status, "OK");
  assert.equal(labelled.sensors[0].observed.ageMs, 3600000);
  assert.match(labelled.sensors[0].observed.ageLabel, /1\.0 h old/);
  assert.equal(labelled.sensors[0].freshness.stale, null); // no maxAge stated
  // Same reading with a 30 min max age: stale, not judged.
  const stale = detectDrift({
    points: [pt("deflection", 1.1)], baselines: baseline, thresholds: threshold,
    now, maxAgeMs: 1800000,
  });
  assert.equal(stale.verdict, "NOT_COMPUTED");
  assert.equal(stale.sensors[0].status, "NOT_COMPUTED");
  assert.equal(stale.sensors[0].freshness.stale, true);
  assert.match(stale.sensors[0].reason, /stale/);
  // A drift-sized stale reading is also not judged DRIFT on old data.
  const staleDrift = detectDrift({
    points: [pt("deflection", 9)], baselines: baseline, thresholds: threshold,
    now, maxAge: 1800000, // alias, also ms
  });
  assert.equal(staleDrift.sensors[0].status, "NOT_COMPUTED");
  // Fresh enough under the stated max age judges normally.
  const fresh = detectDrift({
    points: [pt("deflection", 1.1)], baselines: baseline, thresholds: threshold,
    now, maxAgeMs: 7200000,
  });
  assert.equal(fresh.sensors[0].status, "OK");
  assert.equal(fresh.sensors[0].freshness.stale, false);
  assert.equal(detectDrift({ points: [pt("deflection", 1.1)], baselines: baseline,
    thresholds: threshold, now, maxAgeMs: -1 }).ok, false);
});

test("drift: direct points get ingest validation parity (quality/unit/ts/value)", () => {
  for (const points of [
    [pt("deflection", 1.1, "mm", T0, "great")],        // bad quality enum
    [pt("deflection", 1.1, "", T0)],                    // missing unit
    [pt("deflection", 1.1, "mm", "not a date")],        // bad timestamp
    [pt("deflection", Number.NaN)],                     // non-finite value
    [pt("deflection", 1.1), pt("deflection", 0.05, "in", T0 + 1)], // mixed units, one sensor
    [{ value: 1.1, unit: "mm", ts: T0 }],               // missing sensorId
  ]) {
    const r = detectDrift({ points, baselines: baseline, thresholds: threshold });
    assert.equal(r.ok, false, JSON.stringify(points));
  }
  assert.match(
    detectDrift({ points: [pt("deflection", 1.1, "mm", T0, "great")], baselines: baseline, thresholds: threshold }).message,
    /quality must be one of/);
});

test("script DTU tamper: edited declaration refuses under the original binding hash", () => {
  const { dtu } = createScriptDtu(scriptDecl);
  const clone = () => JSON.parse(JSON.stringify(dtu));
  // Widened envelope.
  const widened = clone(); widened.params[0].max = 999999;
  let r = runScript(widened, { values: { length: 50000, width: 100 }, currentRevision: 3 });
  assert.equal(r.ok, false);
  assert.equal(r.error, "binding_hash_mismatch");
  // Edited expression.
  const reExpr = clone(); reExpr.outputs[0].expr = "length * width * 100";
  r = runScript(reExpr, { values: { length: 200, width: 100 }, currentRevision: 3 });
  assert.equal(r.ok, false);
  assert.equal(r.error, "binding_hash_mismatch");
  // Edited title / default source are declaration edits too.
  const retitled = clone(); retitled.title = "Forged";
  assert.equal(runScript(retitled, { values: { length: 200, width: 100 }, currentRevision: 3 }).error,
    "binding_hash_mismatch");
  const reDefault = clone(); reDefault.params[2].default = 25;
  assert.equal(runScript(reDefault, { values: { length: 200, width: 100 }, currentRevision: 3 }).error,
    "binding_hash_mismatch");
  // Firmware refuses a tampered declaration as well.
  const fw = firmwareSkeleton(widened);
  assert.equal(fw.ok, false);
  assert.equal(fw.error, "binding_hash_mismatch");
  // checkBinding names the mismatch, never "bound".
  const cb = checkBinding(widened, { revision: 3 });
  assert.equal(cb.ok, false);
  assert.equal(cb.error, "binding_hash_mismatch");
  // The untouched DTU still runs.
  assert.equal(runScript(clone(), { values: { length: 200, width: 100 }, currentRevision: 3 }).ok, true);
});

test("script DTU receipt flags digestUnchecked when a digest is omitted", () => {
  // No designDigest at creation, none at run.
  const { dtu } = createScriptDtu(scriptDecl);
  const r = runScript(dtu, { values: { length: 200, width: 100 }, currentRevision: 3 });
  assert.equal(r.ok, true);
  assert.equal(r.digestUnchecked, true);
  assert.match(r.note, /digest was not checked/);
  // Digest bound but not stated at run: still unchecked.
  const digest = "a".repeat(64);
  const bound = createScriptDtu({ ...scriptDecl, designDigest: digest }).dtu;
  assert.equal(runScript(bound, { values: { length: 200, width: 100 }, currentRevision: 3 }).digestUnchecked, true);
  // Both stated and equal: checked.
  const checked = runScript(bound, { values: { length: 200, width: 100 }, currentRevision: 3, currentDigest: digest });
  assert.equal(checked.ok, true);
  assert.equal(checked.digestUnchecked, false);
  assert.equal(checkBinding(bound, { revision: 3 }).digestUnchecked, true);
  assert.equal(checkBinding(bound, { revision: 3, designDigest: digest }).digestUnchecked, false);
  assert.equal(firmwareSkeleton(bound).digestUnchecked, true);
  assert.equal(firmwareSkeleton(bound, { currentDigest: digest }).digestUnchecked, false);
});

test("firmware skeleton: comment breakout via target/id/title/defaultSource is stripped", () => {
  const evil = "x */ int evil(void){return 1;} /*\r\nint also_evil;";
  const { dtu } = createScriptDtu({
    ...scriptDecl,
    id: `script ${evil}`, title: `Title ${evil}`,
    params: scriptDecl.params.map((p) => (p.name === "thickness"
      ? { ...p, defaultSource: `stock ${evil}` } : p)),
  });
  const fw = firmwareSkeleton(dtu, { target: `MCU ${evil}` });
  assert.equal(fw.ok, true, JSON.stringify(fw));
  // No injected code line, and no terminator smuggled before evil code.
  assert.equal(/^int (also_)?evil/m.test(fw.text), false);
  assert.equal(fw.text.includes("*/ int evil"), false);
  assert.equal(fw.text.includes("\rint"), false);
  // Every line mentioning the payload is a comment line.
  for (const line of fw.text.split("\n")) {
    if (line.includes("evil")) {
      assert.ok(line.trimStart().startsWith("/*") || line.trimStart().startsWith("*"), line);
    }
  }
  // Nested terminator re-formation ("**//" → "*/") is stripped too.
  const nested = firmwareSkeleton(createScriptDtu(scriptDecl).dtu, { target: "a **// int evil;" });
  assert.equal(nested.text.includes("*/ int evil"), false);
  assert.equal(/^int evil/m.test(nested.text), false);
});

test("dimension algebra: kg + s labelled mm refuses at create and at run", () => {
  const mixed = {
    id: "mixed", title: "Mixed", designId: "design-1", revision: 1,
    params: [
      { name: "m", unit: "kg", dim: "mass", min: 0, max: 100 },
      { name: "t", unit: "s", dim: "time", min: 0, max: 100 },
      { name: "length", unit: "mm", dim: "length", min: 1, max: 400 },
      { name: "ratio", unit: "%", dim: "ratio", min: 0, max: 100 },
    ],
    outputs: [{ name: "out", unit: "mm", dim: "length", expr: "m + t" }],
  };
  const refused = createScriptDtu(mixed);
  assert.equal(refused.ok, false, JSON.stringify(refused));
  assert.match(refused.message, /dimension mismatch/);
  // Other mismatches: mass alone as length, length + declared ratio,
  // length ^ ratio (dimension would vary at run time).
  for (const expr of ["m", "length + ratio", "length ^ ratio", "length * m", "m - t"]) {
    const r = createScriptDtu({ ...mixed, outputs: [{ name: "out", unit: "mm", dim: "length", expr }] });
    assert.equal(r.ok, false, expr);
    assert.match(r.message, /dimension/, expr);
  }
  // Sound algebra passes: length^2 = area, length/width-style ratio,
  // constant adopts the surrounding dimension.
  const sound = createScriptDtu({
    ...mixed,
    outputs: [
      { name: "area", unit: "mm^2", dim: "area", expr: "length ^ 2" },
      { name: "scaled", unit: "mm", dim: "length", expr: "length + 5" },
      { name: "share", unit: "%", dim: "ratio", expr: "length / length * 100" },
    ],
  });
  assert.equal(sound.ok, true, JSON.stringify(sound));
  const ran = runScript(sound.dtu, { values: { m: 1, t: 1, length: 10, ratio: 50 }, currentRevision: 1 });
  assert.equal(ran.ok, true, JSON.stringify(ran));
  assert.equal(ran.outputs.area.value, 100);
  assert.equal(ran.outputs.scaled.value, 15);

  // Run-time parity: a legacy/re-hashed DTU whose hash matches its
  // (dimension-blind) declaration still refuses at run.
  const declaration = {
    id: "legacy", title: "Legacy", designId: "design-1", revision: 1, designDigest: null,
    params: [
      { name: "m", unit: "kg", dim: "mass", min: 0, max: 100, factor: 1, default: null, defaultSource: null },
      { name: "t", unit: "s", dim: "time", min: 0, max: 100, factor: 1, default: null, defaultSource: null },
    ],
    outputs: [
      { name: "out", unit: "mm", dim: "length", min: null, max: null, factor: 0.001, expr: "m + t", identifiers: ["m", "t"] },
    ],
  };
  const legacy = {
    kind: "conkay.parametric-script", ...declaration,
    binding: { designId: "design-1", revision: 1, designDigest: null, hash: sha256Hex(canonicalStringify(declaration)) },
  };
  const legacyRun = runScript(legacy, { values: { m: 1, t: 2 }, currentRevision: 1 });
  assert.equal(legacyRun.ok, false);
  assert.match(legacyRun.message, /dimension mismatch/);
  assert.equal(firmwareSkeleton(legacy).ok, false);
});

test("reserved parameter names and non-finite literals refuse", () => {
  for (const name of ["__defineGetter__", "valueOf", "toString", "constructor", "__proto__"]) {
    const r = createScriptDtu({
      ...scriptDecl,
      params: [{ name, unit: "mm", dim: "length", min: 1, max: 10 }],
      outputs: [{ name: "out", unit: "mm", dim: "length", expr: "5" }],
    });
    assert.equal(r.ok, false, name);
    assert.match(r.message, /reserved/, name);
    assert.equal(evaluateExpression(`${name} + 1`, { [name]: 1 }).ok, false, name);
  }
  // 1e999 is Infinity; Infinity ^ 0 laundered it to a finite 1.
  assert.equal(evaluateExpression("1e999 ^ 0", {}).ok, false);
  assert.match(evaluateExpression("1e999 ^ 0", {}).message, /not finite/);
  assert.equal(evaluateExpression("1e999", {}).ok, false);
  const laundered = createScriptDtu({
    ...scriptDecl,
    outputs: [{ name: "out", unit: "mm", dim: "length", expr: "length * (1e999 ^ 0)" }],
  });
  assert.equal(laundered.ok, false);
  assert.match(laundered.message, /not finite/);
});
