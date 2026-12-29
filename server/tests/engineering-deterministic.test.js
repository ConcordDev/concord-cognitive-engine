// Engineering deterministic additions: STEP/DXF, tolerance stack + GD&T,
// offline handbook / bolt / ISO 286, traceability + FMEA, signed PDF sheet.
// Pure compute + handler-level persistence; no network, no LLM.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import registerEngineeringActions from "../domains/engineering.js";
import {
  convertUnits, toleranceStack, handbookMaterials, boltTorque, iso286Fit,
  fmeaScore, partStep, partDxf, calcSheet, HANDBOOK_MATERIALS,
} from "../lib/engineering/deterministic.js";
import { renderCalcSheetPdf, verifyCalcSheetPdf, extractCalcSheetPdfText } from "../lib/engineering/calc-sheet-pdf.js";
import { applyReceiptDeclaration } from "../lib/receipts/declarations.js";
import { verifyAttestation, resetSigningKeyCache } from "../lib/receipts/attest.js";
import { classifyLensActionRisk } from "../lib/mcp-hermes-identity.js";

const ACTIONS = new Map();
const register = (d, n, fn) => ACTIONS.set(`${d}.${n}`, fn);
const run = (name, input = {}, ctx = { actor: { userId: "eng_det_a" }, userId: "eng_det_a" }) =>
  ACTIONS.get(`engineering.${name}`)(ctx, { id: null, data: input, meta: {} }, input);

before(() => { globalThis._concordSTATE = {}; registerEngineeringActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = {};
  process.env.CONCORD_RECEIPT_SIGNING_KEY = crypto.generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" });
  resetSigningKeyCache();
});

function parseStep(content) {
  const entities = new Map();
  for (const line of content.split("\n")) {
    const m = /^#(\d+)=([A-Z_0-9]+)\((.*)\);$/.exec(line.trim());
    if (m) entities.set(Number(m[1]), { type: m[2], args: m[3] });
  }
  const refs = [...content.matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
  return { entities, refs };
}

describe("STEP + DXF export", () => {
  it("box STEP is AP214 B-rep with resolvable refs, 6 planar faces, mm units", () => {
    const r = partStep({ kind: "box", dimsMm: { width: 100, height: 50, length: 20 }, name: "TEST bracket" });
    assert.equal(r.ok, true, JSON.stringify(r));
    const { content } = r.result;
    assert.match(content, /ISO-10303-21;/);
    assert.match(content, /AUTOMOTIVE_DESIGN/);
    assert.match(content, /MANIFOLD_SOLID_BREP/);
    assert.match(content, /CLOSED_SHELL/);
    assert.match(content, /\.MILLI\.,\.METRE\./);
    const { entities, refs } = parseStep(content);
    assert.equal([...entities.values()].filter((e) => e.type === "ADVANCED_FACE").length, 6);
    assert.equal([...entities.values()].filter((e) => e.type === "PLANE").length, 6);
    for (const ref of refs) assert.ok(entities.has(ref), `dangling #${ref}`);
    assert.equal(r.result.faceCount, 6);
    assert.deepEqual(r.result.boundingBoxMm, { x: 100, y: 50, z: 20 });
  });

  it("cylinder/tube/i-beam/extrusion STEP carry exact surface types; AP242 selectable", () => {
    const cyl = partStep({ kind: "cylinder", dimsMm: { radius: 10, length: 80 }, schema: "AP242" });
    assert.match(cyl.result.content, /AP242_MANAGED_MODEL_BASED_3D_ENGINEERING/);
    assert.match(cyl.result.content, /CYLINDRICAL_SURFACE/);
    assert.match(cyl.result.content, /CIRCLE/);
    const tube = partStep({ kind: "tube", dimsMm: { radius: 15, innerRadius: 11, length: 60 } });
    assert.equal(tube.result.faceCount, 4); // outer + inner cylinder + 2 annuli
    assert.equal((tube.result.content.match(/CYLINDRICAL_SURFACE/g) || []).length, 2);
    const beam = partStep({ kind: "i-beam", dimsMm: { flangeWidth: 100, height: 200, flangeThickness: 12, webThickness: 8, length: 1000 } });
    assert.equal(beam.result.faceCount, 14); // 12 profile sides + 2 ends
    const ext = partStep({ kind: "extrusion", profileMm: [[0, 0], [40, 0], [40, 10], [10, 10], [10, 30], [0, 30]], dimsMm: { depth: 5 } });
    assert.equal(ext.result.faceCount, 8);
    const sph = partStep({ kind: "sphere", dimsMm: { radius: 12 } });
    assert.match(sph.result.content, /SPHERICAL_SURFACE/);
  });

  it("STEP/DXF refuse coerced or impossible geometry, atomically", () => {
    for (const bad of [
      { kind: "box", dimsMm: { width: "100", height: 50, length: 20 } },
      { kind: "box", dimsMm: { width: -1, height: 50, length: 20 } },
      { kind: "tube", dimsMm: { radius: 10, innerRadius: 10, length: 5 } },
      { kind: "extrusion", profileMm: [[0, 0], [10, 0]], dimsMm: { depth: 5 } },
      { kind: "nope", dimsMm: {} },
    ]) {
      const r = partStep(bad);
      assert.equal(r.ok, false, JSON.stringify(bad));
      assert.equal(r.error, "invalid_input");
      assert.ok(r.field && r.message);
    }
  });

  it("DXF is AutoCAD R12 ASCII with cut profile entities and mm header", () => {
    const r = partDxf({ kind: "i-beam", dimsMm: { flangeWidth: 100, height: 200, flangeThickness: 12, webThickness: 8, length: 1000 } });
    assert.equal(r.ok, true);
    assert.match(r.result.content, /AC1009/);
    assert.match(r.result.content, /\$INSUNITS/);
    assert.match(r.result.content, /POLYLINE/);
    assert.match(r.result.content, /CUT/);
    assert.ok(r.result.entityCount >= 14);
    const tube = partDxf({ kind: "tube", dimsMm: { radius: 15, innerRadius: 11, length: 60 } });
    assert.equal((tube.result.content.match(/\nCIRCLE\n/g) || []).length, 2);
  });
});

describe("tolerance stack-up + GD&T + units", () => {
  const stack = {
    unit: "mm",
    contributors: [
      { name: "housing", nominal: 50, plus: 0.1, minus: 0.1, direction: 1 },
      { name: "shaft", nominal: 49.8, plus: 0.05, minus: 0.05, direction: -1 },
    ],
    requirement: { minGap: 0.02 },
  };
  it("worst-case and RSS match hand arithmetic; requirement passes with margin", () => {
    const r = toleranceStack(stack);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(Math.abs(r.result.nominalGap - 0.2) < 1e-9);
    assert.ok(Math.abs(r.result.worstCase.min - 0.05) < 1e-9);
    assert.ok(Math.abs(r.result.worstCase.max - 0.35) < 1e-9);
    assert.ok(Math.abs(r.result.rss.tolerance - Math.sqrt(0.1 ** 2 + 0.05 ** 2)) < 1e-9);
    assert.equal(r.result.requirement.status, "PASS");
    assert.ok(Math.abs(r.result.requirement.marginMin - 0.03) < 1e-9);
    assert.equal(r.result.contributors[0].varianceSharePct > 79, true);
  });
  it("asymmetric tolerances, inch contributors, GD&T position zone, failing gap", () => {
    const r = toleranceStack({
      unit: "mm",
      contributors: [
        { name: "plate", nominal: 1, plus: 0.01, minus: 0, direction: 1, unit: "in" },
        { name: "pin position", nominal: 25, direction: -1, gdt: { type: "position", tolerance: 0.1 } },
      ],
      requirement: { minGap: 0.5 },
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(Math.abs(r.result.nominalGap - 0.4) < 1e-9);
    // plate +0.254/-0 mm, position zone contributes +/-0.05
    assert.ok(Math.abs(r.result.worstCase.max - (0.4 + 0.254 + 0.05)) < 1e-9);
    assert.equal(r.result.requirement.status, "FAIL");
    assert.match(r.result.contributors[1].note, /position/);
  });
  it("strict validation: strings, bad direction, unknown unit refused with field", () => {
    for (const bad of [
      { contributors: [{ name: "a", nominal: "5", plus: 0.1, minus: 0.1, direction: 1 }] },
      { contributors: [{ name: "a", nominal: 5, plus: 0.1, minus: 0.1, direction: 2 }] },
      { contributors: [{ name: "a", nominal: 5, plus: -0.1, minus: 0.1, direction: 1 }] },
      { contributors: [] },
      { unit: "furlong", contributors: stack.contributors },
    ]) {
      const r = toleranceStack(bad);
      assert.equal(r.ok, false, JSON.stringify(bad));
      assert.ok(r.field);
    }
  });
  it("unit conversion checks dimensions (ksi/MPa, lbf-in/N·m, mm/in)", () => {
    assert.ok(Math.abs(convertUnits({ value: 1, from: "ksi", to: "MPa" }).result.value - 6.894757) < 1e-6);
    assert.ok(Math.abs(convertUnits({ value: 100, from: "lbf-in", to: "N·m" }).result.value - 11.2984829) < 1e-6);
    assert.equal(convertUnits({ value: 25.4, from: "mm", to: "in" }).result.value, 1);
    const bad = convertUnits({ value: 1, from: "mm", to: "MPa" });
    assert.equal(bad.ok, false);
    assert.match(bad.message, /dimension/);
    assert.equal(convertUnits({ value: "1", from: "mm", to: "in" }).ok, false);
  });
});

describe("offline handbook, bolt torque, ISO 286", () => {
  it("five cited materials with typical room-temperature values", () => {
    const r = handbookMaterials({});
    assert.equal(r.ok, true);
    assert.deepEqual(r.result.materials.map((m) => m.id),
      ["aluminum-6061-t6", "aluminum-7075-t6", "titanium-ti6al4v", "stainless-316", "inconel-718"]);
    for (const m of r.result.materials) {
      assert.ok(m.yieldMPa > 0 && m.utsMPa >= m.yieldMPa && m.modulusGPa > 0 && m.cteUmPerMK > 0 && m.densityKgM3 > 0, m.id);
      assert.match(m.source, /MatWeb|ASM|Special Metals/);
      assert.match(m.basis, /typical/i);
    }
    assert.equal(HANDBOOK_MATERIALS["aluminum-6061-t6"].yieldMPa, 276);
    assert.equal(HANDBOOK_MATERIALS["inconel-718"].yieldMPa, 1034);
    assert.equal(handbookMaterials({ id: "unobtanium" }).ok, false);
  });
  it("M10 8.8 dry bolt at 75% proof: T = K d F with standard stress area", () => {
    const r = boltTorque({ size: "M10", grade: "8.8", friction: "dry", preloadFractionOfProof: 0.75 });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(Math.abs(r.result.stressAreaMm2 - 58.0) < 0.2);
    const expectedF = 0.75 * 580 * r.result.stressAreaMm2;
    assert.ok(Math.abs(r.result.preloadN - expectedF) < 1);
    assert.ok(Math.abs(r.result.torqueNm - (0.2 * 0.01 * expectedF)) < 0.05);
    assert.ok(r.result.torqueLbfIn > 0);
    const back = boltTorque({ size: "M10", grade: "8.8", friction: "dry", torqueNm: r.result.torqueNm });
    assert.ok(Math.abs(back.result.preloadN - r.result.preloadN) < 1);
    assert.equal(boltTorque({ size: "M10", grade: "8.8", preloadFractionOfProof: "0.75" }).ok, false);
    assert.equal(boltTorque({ size: "M99", grade: "8.8" }).ok, false);
  });
  it("ISO 286: 25 H7/g6 clearance fit matches standard table", () => {
    const r = iso286Fit({ nominalMm: 25, hole: "H7", shaft: "g6" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual([r.result.hole.lowerUm, r.result.hole.upperUm], [0, 21]);
    assert.deepEqual([r.result.shaft.lowerUm, r.result.shaft.upperUm], [-20, -7]);
    assert.equal(r.result.fitType, "clearance");
    assert.deepEqual([r.result.clearanceMinUm, r.result.clearanceMaxUm], [7, 41]);
    const press = iso286Fit({ nominalMm: 25, hole: "H7", shaft: "p6" });
    assert.equal(press.result.fitType, "interference");
    assert.equal(iso286Fit({ nominalMm: 25, hole: "X9", shaft: "g6" }).ok, false);
    assert.equal(iso286Fit({ nominalMm: "25", hole: "H7", shaft: "g6" }).ok, false);
  });
});

describe("calc sheet + signed PDF", () => {
  const sheetIn = {
    title: "TEST tie bar", materialId: "aluminum-6061-t6",
    force: { value: 10000, unit: "N" }, area: { value: 100, unit: "mm2" },
    requiredSafetyFactor: 2,
  };
  it("axial stress sheet: equations, units, safety-factor check", () => {
    const r = calcSheet(sheetIn);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.results.stressMPa, 100);
    assert.ok(Math.abs(r.result.results.safetyFactor - 2.76) < 1e-9);
    assert.equal(r.result.verdict.status, "PASS");
    assert.ok(r.result.equations.some((e) => /sigma = F \/ A/.test(e)));
    assert.equal(calcSheet({ ...sheetIn, force: { value: "10000", unit: "N" } }).ok, false);
  });
  it("declaration gate signs toleranceStack + calcSheet; tamper fails verify", async () => {
    const raw = run("calcSheet", sheetIn);
    assert.equal(raw.ok, true, JSON.stringify(raw));
    const signed = applyReceiptDeclaration({ domain: "engineering", action: "calcSheet", inputs: sheetIn, raw });
    assert.equal(signed.result.signed, true, signed.result.signingReason);
    assert.equal(verifyAttestation(signed.result.calcReceipt).valid, true);
    const tampered = structuredClone(signed.result.calcReceipt);
    tampered.results.safetyFactor = 99;
    assert.equal(verifyAttestation(tampered).valid, false);

    const tolIn = {
      unit: "mm",
      contributors: [
        { name: "housing", nominal: 50, plus: 0.1, minus: 0.1, direction: 1 },
        { name: "shaft", nominal: 49.8, plus: 0.05, minus: 0.05, direction: -1 },
      ],
      requirement: { minGap: 0.02 },
    };
    const tolSigned = applyReceiptDeclaration({
      domain: "engineering", action: "toleranceStack", inputs: tolIn, raw: run("toleranceStack", tolIn),
    });
    assert.equal(tolSigned.result.signed, true, tolSigned.result.signingReason);
    assert.equal(tolSigned.result.calcReceipt.verdict.status, "PASS");
  });
  it("PDF carries inputs/results/signature; content verify passes, tamper fails, bytes deterministic", async () => {
    const raw = run("calcSheet", sheetIn);
    const signed = applyReceiptDeclaration({ domain: "engineering", action: "calcSheet", inputs: sheetIn, raw });
    const receipt = signed.result.calcReceipt;
    const pdf1 = await renderCalcSheetPdf({ sheet: raw.result, receipt });
    const pdf2 = await renderCalcSheetPdf({ sheet: raw.result, receipt });
    assert.ok(pdf1.subarray(0, 5).toString() === "%PDF-");
    assert.ok(pdf1.equals(pdf2), "same sheet+receipt renders identical bytes");
    const text = extractCalcSheetPdfText(pdf1);
    assert.match(text, /TEST tie bar/);
    assert.match(text, /sigma = F \/ A/);
    assert.match(text, /Safety factor/);
    assert.match(text, /Ed25519/);
    assert.match(text, /api\/receipts\/verify/);
    assert.equal((await verifyCalcSheetPdf(pdf1)).valid, true);
    const hexSf = Buffer.from("2.76", "latin1").toString("hex");
    assert.ok(pdf1.toString("latin1").includes(hexSf), "printed SF present in text layer");
    const tampered = Buffer.from(pdf1.toString("latin1").replace(hexSf, Buffer.from("9.99", "latin1").toString("hex")), "latin1");
    assert.equal((await verifyCalcSheetPdf(tampered)).valid, false);
    // Handler refuses an unsigned receipt.
    const refused = await run("calcSheetPdf", { sheet: raw.result, receipt: { ...receipt, signature: { signature: null } } });
    assert.equal(refused.ok, false);
    const okPdf = await run("calcSheetPdf", { sheet: raw.result, receipt });
    assert.equal(okPdf.ok, true, JSON.stringify(okPdf).slice(0, 300));
    assert.ok(Buffer.from(okPdf.result.base64, "base64").subarray(0, 5).toString() === "%PDF-");
  });
});

describe("traceability + FMEA records (auth, isolation, dedupe, DTU)", () => {
  it("requirement -> signed calc -> record; idempotent; other account cannot see it", async () => {
    const tolIn = {
      unit: "mm",
      contributors: [
        { name: "housing", nominal: 50, plus: 0.1, minus: 0.1, direction: 1 },
        { name: "shaft", nominal: 49.8, plus: 0.05, minus: 0.05, direction: -1 },
      ],
      requirement: { minGap: 0.02 },
    };
    const signed = applyReceiptDeclaration({
      domain: "engineering", action: "toleranceStack", inputs: tolIn, raw: run("toleranceStack", tolIn),
    });
    const dtuCalls = [];
    const ctx = {
      actor: { userId: "eng_det_a" }, userId: "eng_det_a",
      runMacro: async (d, n, input) => { dtuCalls.push([d, n, input]); return { ok: true, dtu: { id: "dtu_test_1" } }; },
    };
    const saveIn = {
      requirement: { id: "REQ-TEST-1", text: "Gap stays positive", minGap: 0.02, unit: "mm" },
      calcKind: "toleranceStack", receipt: signed.result.calcReceipt,
      idempotencyKey: "test-key-1",
    };
    const saved = await run("save-requirement-record", saveIn, ctx);
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.equal(saved.result.record.status, "PASS");
    assert.equal(saved.result.record.dtuId, "dtu_test_1");
    assert.equal(saved.result.record.receiptDigest, signed.result.calcReceipt.signature.digest);
    assert.equal(dtuCalls.length, 1);
    assert.equal(dtuCalls[0][0], "dtu");
    assert.equal(dtuCalls[0][2].meta.visibility, "private");
    const again = await run("save-requirement-record", saveIn, ctx);
    assert.equal(again.result.deduped, true);
    assert.equal(again.result.record.id, saved.result.record.id);
    assert.equal(dtuCalls.length, 1, "dedupe must not mint a second DTU");
    const mine = await run("list-requirement-records", {}, ctx);
    assert.equal(mine.result.records.length, 1);
    const other = await run("list-requirement-records", {}, { actor: { userId: "eng_det_b" }, userId: "eng_det_b" });
    assert.equal(other.result.records.length, 0);
    const anon = await run("save-requirement-record", saveIn, { actor: { userId: "anon" }, userId: "anon" });
    assert.equal(anon.ok, false);
    // Tampered receipt cannot be recorded as verified.
    const bad = structuredClone(saveIn);
    bad.idempotencyKey = "test-key-2";
    bad.receipt.results.worstCaseMin = 99;
    assert.equal((await run("save-requirement-record", bad, ctx)).ok, false);
  });

  it("FMEA scoring, strict 1-10 integers, saved per user with DTU", async () => {
    const rows = [
      { item: "TEST seal", failureMode: "leaks", effect: "loss of pressure", severity: 8, occurrence: 3, detection: 4 },
      { item: "TEST label", failureMode: "fades", effect: "cosmetic", severity: 2, occurrence: 5, detection: 2 },
    ];
    const scored = fmeaScore({ rows });
    assert.equal(scored.ok, true);
    assert.equal(scored.result.rows[0].rpn, 96);
    assert.equal(scored.result.summary.maxRpn, 96);
    assert.equal(fmeaScore({ rows: [{ ...rows[0], severity: 11 }] }).ok, false);
    assert.equal(fmeaScore({ rows: [{ ...rows[0], severity: "8" }] }).ok, false);
    assert.equal(fmeaScore({ rows: [{ ...rows[0], severity: 8.5 }] }).ok, false);
    const ctx = {
      actor: { userId: "eng_det_a" }, userId: "eng_det_a",
      runMacro: async () => ({ ok: true, dtu: { id: "dtu_fmea_1" } }),
    };
    const saved = await run("save-fmea", { title: "TEST FMEA", rows, idempotencyKey: "fmea-1" }, ctx);
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.equal(saved.result.record.dtuId, "dtu_fmea_1");
    const list = await run("list-fmea", {}, ctx);
    assert.equal(list.result.records.length, 1);
    const other = await run("list-fmea", {}, { actor: { userId: "eng_det_b" }, userId: "eng_det_b" });
    assert.equal(other.result.records.length, 0);
  });

  it("MCP risk classes: calculators compute, saves write", () => {
    for (const a of ["partStep", "partDxf", "toleranceStack", "convertUnits", "handbookMaterials", "boltTorque", "iso286Fit", "calcSheet", "calcSheetPdf", "fmeaScore", "list-requirement-records", "list-fmea"]) {
      assert.equal(classifyLensActionRisk("engineering", a), "compute", a);
    }
    for (const a of ["save-requirement-record", "save-fmea"]) {
      assert.equal(classifyLensActionRisk("engineering", a), "write", a);
    }
  });
});

describe("hardening pins (shared topology, signed inputs, units)", () => {
  it("STEP shell is topologically shared: every edge used by exactly two faces", () => {
    for (const input of [
      { kind: "box", dimsMm: { width: 100, height: 50, length: 20 } },
      { kind: "cylinder", dimsMm: { radius: 10, length: 80 } },
      { kind: "tube", dimsMm: { radius: 15, innerRadius: 11, length: 60 } },
      { kind: "rect-tube", dimsMm: { width: 60, height: 40, wallThickness: 3, length: 200 } },
      { kind: "sphere", dimsMm: { radius: 12 } },
      { kind: "i-beam", dimsMm: { flangeWidth: 100, height: 200, flangeThickness: 12, webThickness: 8, length: 1000 } },
    ]) {
      const { entities } = parseStep(partStep(input).result.content);
      const uses = new Map();
      for (const e of entities.values()) {
        if (e.type !== "ORIENTED_EDGE") continue;
        const ref = Number(/#(\d+)/.exec(e.args.split(",").slice(2).join(","))[1]);
        uses.set(ref, (uses.get(ref) || 0) + 1);
      }
      assert.ok(uses.size > 0, input.kind);
      for (const [ref, n] of uses) assert.equal(n, 2, `${input.kind} edge #${ref} used ${n}x`);
    }
    const box = parseStep(partStep({ kind: "box", dimsMm: { width: 100, height: 50, length: 20 } }).result.content);
    assert.equal([...box.entities.values()].filter((e) => e.type === "VERTEX_POINT").length, 8);
  });

  it("PDF verify checks printed inputs against the signed receipt; handler refuses mismatched sheet", async () => {
    const sheetIn = {
      title: "TEST tie bar", materialId: "aluminum-6061-t6",
      force: { value: 10000, unit: "N" }, area: { value: 100, unit: "mm2" },
      requiredSafetyFactor: 2,
    };
    const raw = run("calcSheet", sheetIn);
    const signed = applyReceiptDeclaration({ domain: "engineering", action: "calcSheet", inputs: sheetIn, raw });
    const receipt = signed.result.calcReceipt;
    const pdf = await renderCalcSheetPdf({ sheet: raw.result, receipt });
    const hexForce = Buffer.from("10000 N", "latin1").toString("hex");
    assert.ok(pdf.toString("latin1").includes(hexForce));
    const tampered = Buffer.from(pdf.toString("latin1").replace(hexForce, Buffer.from("99999 N", "latin1").toString("hex")), "latin1");
    assert.equal((await verifyCalcSheetPdf(tampered)).valid, false, "printed force edited");
    const lyingSheet = structuredClone(raw.result);
    lyingSheet.inputs.forceN = 99999;
    const refused = await run("calcSheetPdf", { sheet: lyingSheet, receipt });
    assert.equal(refused.ok, false, "sheet inputs must match signed inputs");
  });

  it("requirement record refuses a unit that differs from the signed receipt", async () => {
    const tolIn = {
      unit: "mm",
      contributors: [
        { name: "housing", nominal: 50, plus: 0.1, minus: 0.1, direction: 1 },
        { name: "shaft", nominal: 49.8, plus: 0.05, minus: 0.05, direction: -1 },
      ],
      requirement: { minGap: 0.02 },
    };
    const signed = applyReceiptDeclaration({
      domain: "engineering", action: "toleranceStack", inputs: tolIn, raw: run("toleranceStack", tolIn),
    });
    const ctx = { actor: { userId: "eng_det_a" }, userId: "eng_det_a", runMacro: async () => ({ ok: true, dtu: { id: "dtu_x" } }) };
    const wrong = await run("save-requirement-record", {
      requirement: { id: "REQ-TEST-U", text: "gap", minGap: 0.001, unit: "in" },
      calcKind: "toleranceStack", receipt: signed.result.calcReceipt,
    }, ctx);
    assert.equal(wrong.ok, false);
    assert.match(wrong.message, /unit/i);
  });
});

describe("audit-1 pins (signed PDF full field set, simple extrusion profile)", () => {
  const failIn = {
    title: "TEST audit", materialId: "aluminum-6061-t6",
    force: { value: 50000, unit: "N" }, area: { value: 100, unit: "mm2" },
    requiredSafetyFactor: 2,
  };
  const signedFailSheet = () => {
    const raw = run("calcSheet", failIn);
    assert.equal(raw.ok, true, JSON.stringify(raw));
    assert.equal(raw.result.results.stressMPa, 500);
    assert.equal(raw.result.results.safetyFactor, 0.552);
    assert.equal(raw.result.results.allowableForceN, 13800);
    assert.equal(raw.result.verdict.status, "FAIL");
    const signed = applyReceiptDeclaration({ domain: "engineering", action: "calcSheet", inputs: failIn, raw });
    assert.equal(signed.result.signed, true, signed.result.signingReason);
    return { raw, receipt: signed.result.calcReceipt };
  };
  const tamperHex = (buf, from, to) => {
    assert.equal(from.length, to.length, `same-length edit ${from} -> ${to}`);
    const hex = (s) => Buffer.from(s, "latin1").toString("hex");
    const rawS = buf.toString("latin1");
    assert.ok(rawS.includes(hex(from)), `printed text present: ${from}`);
    return Buffer.from(rawS.replace(hex(from), hex(to)), "latin1");
  };

  it("receipt carries the full printed field set inside the signed bytes", () => {
    const { raw, receipt } = signedFailSheet();
    assert.equal(receipt.inputs.title, "TEST audit");
    assert.equal(receipt.inputs.material, raw.result.inputs.material);
    assert.equal(receipt.inputs.yieldStrengthKsi, raw.result.inputs.yieldStrengthKsi);
    assert.equal(receipt.inputs.forceLbf, raw.result.inputs.forceLbf);
    assert.equal(receipt.inputs.areaIn2, raw.result.inputs.areaIn2);
    assert.equal(receipt.inputs.materialSource, raw.result.inputs.materialSource);
    assert.deepEqual(receipt.designBasis?.equations, raw.result.equations);
    assert.equal(receipt.results.stressKsi, raw.result.results.stressKsi);
    assert.equal(receipt.results.allowableForceN, 13800);
    assert.deepEqual(receipt.results.checks, raw.result.checks);
    assert.equal(receipt.verdict.status, "FAIL");
    assert.equal(receipt.verdict.text, raw.result.verdict.basis);
    assert.deepEqual(receipt.assumptions, raw.result.assumptions);
    assert.deepEqual(receipt.outOfScope, raw.result.outOfScope);
    assert.equal(verifyAttestation(receipt).valid, true);
  });

  it("handler and renderer refuse every forged sheet field, not a subset", async () => {
    const { raw, receipt } = signedFailSheet();
    const forgeries = [
      ["verdict", (s) => { s.verdict = { status: "PASS", basis: "forged" }; }],
      ["verdict basis", (s) => { s.verdict.basis = "forged basis"; }],
      ["material", (s) => { s.inputs.material = "Unobtainium (certified)"; }],
      ["materialId", (s) => { s.inputs.materialId = "titanium-ti-6al-4v"; }],
      ["materialSource", (s) => { s.inputs.materialSource = "forged source"; }],
      ["allowableForceN", (s) => { s.results.allowableForceN = 999999; }],
      ["checks", (s) => { s.checks = [{ name: "Stress below yield", status: "PASS", detail: "all good" }]; }],
      ["title", (s) => { s.title = "Approved design"; }],
      ["stressKsi", (s) => { s.results.stressKsi = 1; }],
      ["forceLbf", (s) => { s.inputs.forceLbf = 1; }],
      ["yieldStrengthKsi", (s) => { s.inputs.yieldStrengthKsi = 999; }],
      ["areaIn2", (s) => { s.inputs.areaIn2 = 99; }],
      ["equations", (s) => { s.equations = ["sigma = F / (2*A)"]; }],
      ["assumptions", (s) => { s.assumptions = ["No assumptions."]; }],
      ["outOfScope", (s) => { s.outOfScope = []; }],
      ["kind", (s) => { s.kind = "buckling"; }],
    ];
    for (const [label, mutate] of forgeries) {
      const lying = structuredClone(raw.result);
      mutate(lying);
      const refused = await run("calcSheetPdf", { sheet: lying, receipt });
      assert.equal(refused.ok, false, `handler must refuse forged ${label}`);
      await assert.rejects(async () => renderCalcSheetPdf({ sheet: lying, receipt }), /does not match the signed receipt/, `renderer must refuse forged ${label}`);
    }
    const okPdf = await run("calcSheetPdf", { sheet: raw.result, receipt });
    assert.equal(okPdf.ok, true, JSON.stringify(okPdf).slice(0, 300));
    assert.equal((await verifyCalcSheetPdf(Buffer.from(okPdf.result.base64, "base64"))).valid, true);
  });

  it("declaration gate will not sign a forged calc-sheet result", () => {
    for (const mutate of [
      (s) => { s.verdict = { status: "PASS", basis: "forged" }; },
      (s) => { s.checks = [{ name: "Stress below yield", status: "PASS", detail: "all good" }]; },
      (s) => { s.inputs.material = "Unobtainium (certified)"; },
      (s) => { s.title = "Approved design"; },
      (s) => { s.results.allowableForceN = 999999; },
      (s) => { s.inputs.forceLbf = 1; },
    ]) {
      const raw = run("calcSheet", failIn);
      mutate(raw.result);
      const signed = applyReceiptDeclaration({ domain: "engineering", action: "calcSheet", inputs: failIn, raw });
      assert.notEqual(signed.result.signed, true, "forged result must not be signed");
    }
  });

  it("same-length printed edits to every field fail PDF verification", async () => {
    const { raw, receipt } = signedFailSheet();
    const pdf = await renderCalcSheetPdf({ sheet: raw.result, receipt });
    assert.equal((await verifyCalcSheetPdf(pdf)).valid, true);
    const edits = [
      ["title", "TEST audit", "TEST forge"],
      ["verdict", "Verdict: FAIL", "Verdict: PASS"],
      ["material", "Aluminum 6061-T6", "Aluminum 7075-T6"],
      ["allowable", "Allowable force at required SF: 13800", "Allowable force at required SF: 93800"],
      ["force lbf", `${raw.result.inputs.forceLbf} lbf`, `${String(raw.result.inputs.forceLbf).slice(0, -1)}8 lbf`],
      ["stress ksi", `${raw.result.results.stressKsi} ksi`, `${String(raw.result.results.stressKsi).slice(0, -1)}8 ksi`],
      ["yield ksi", `(${raw.result.inputs.yieldStrengthKsi} ksi)`, `(${String(raw.result.inputs.yieldStrengthKsi).slice(0, -1)}9 ksi)`],
      ["area in2", `${raw.result.inputs.areaIn2} in2`, `${String(raw.result.inputs.areaIn2).slice(0, -1)}9 in2`],
      ["required SF", "Required safety factor: 2", "Required safety factor: 9"],
      ["check status", "FAIL - Stress below yield", "PASS - Stress below yield"],
      ["signed claim", "deterministic, signed", "deterministic, forged"],
    ];
    // Some runs are kerned into hex fragments, so a printed edit is applied
    // to the decoded text run and re-encoded at the same printed length.
    const tamperRun = (buf, from, to) => {
      assert.equal(from.length, to.length, `same-length edit ${from} -> ${to}`);
      const rawS = buf.toString("latin1");
      let done = false;
      const out = rawS.replace(/\[((?:<[0-9a-fA-F\s]+>|-?\d+(?:\.\d+)?|\s)+)\]\s*TJ/g, (m, inner) => {
        if (done) return m;
        let line = "";
        for (const h of inner.matchAll(/<([0-9a-fA-F\s]+)>/g)) {
          const hex = h[1].replace(/\s+/g, "");
          for (let i = 0; i + 1 < hex.length; i += 2) line += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
        }
        if (!line.includes(from)) return m;
        done = true;
        return `[<${Buffer.from(line.replace(from, to), "latin1").toString("hex")}> 0] TJ`;
      });
      assert.ok(done, `printed text present: ${from}`);
      return Buffer.from(out, "latin1");
    };
    for (const [label, from, to] of edits) {
      assert.equal((await verifyCalcSheetPdf(tamperRun(pdf, from, to))).valid, false, `printed ${label} edit must fail verify`);
    }
    // Byte-level same-length edits (the audit's title/force/stress cases).
    for (const [label, from, to] of [
      ["title bytes", "TEST audit", "TEST forge"],
      ["force lbf bytes", `${raw.result.inputs.forceLbf} lbf`, `${String(raw.result.inputs.forceLbf).slice(0, -1)}8 lbf`],
      ["stress ksi bytes", `${raw.result.results.stressKsi} ksi`, `${String(raw.result.results.stressKsi).slice(0, -1)}8 ksi`],
    ]) {
      assert.equal((await verifyCalcSheetPdf(tamperHex(pdf, from, to))).valid, false, `printed ${label} edit must fail verify`);
    }
  });

  it("extrusion refuses duplicate, zero-length, touching and self-intersecting profiles", () => {
    const badProfiles = [
      ["bow-tie crossing", [[0, 0], [12, 10], [10, 0], [0, 8]], /self-intersect/i],
      ["duplicate consecutive point", [[0, 0], [10, 0], [10, 0], [10, 10], [0, 10]], /duplicate|zero-length/i],
      ["closing point repeated", [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], /duplicate|zero-length/i],
      ["vertex repeated non-consecutively", [[0, 0], [10, 0], [10, 10], [0, 0], [0, 10]], /duplicate|self-intersect|touch/i],
      ["near-duplicate below export resolution", [[0, 0], [10, 0], [10.0000001, 0], [10, 10], [0, 10]], /duplicate|zero-length/i],
      ["vertex touching a non-adjacent edge", [[0, 0], [10, 0], [10, 10], [5, 0], [0, 10]], /self-intersect|touch/i],
      ["collinear backtrack overlap", [[0, 0], [10, 0], [5, 0], [5, 10], [0, 10]], /self-intersect|overlap|touch/i],
      ["collinear non-adjacent overlap", [[0, 0], [10, 0], [10, 4], [4, 4], [4, 0], [8, 0], [8, 8], [0, 8]], /self-intersect|overlap|touch/i],
    ];
    for (const [label, profileMm, message] of badProfiles) {
      for (const fn of [partStep, partDxf]) {
        const r = fn({ kind: "extrusion", profileMm, dimsMm: { depth: 5 } });
        assert.equal(r.ok, false, `${label} must be refused`);
        assert.equal(r.field, "profileMm", label);
        assert.match(r.message, message, label);
      }
    }
  });

  it("valid concave and straight-through collinear profiles still export", () => {
    for (const profileMm of [
      [[0, 0], [40, 0], [40, 10], [10, 10], [10, 30], [0, 30]], // L, concave
      [[0, 0], [30, 0], [30, 30], [20, 30], [20, 10], [10, 10], [10, 30], [0, 30]], // U notch, concave
      [[0, 0], [5, 0], [10, 0], [10, 10], [0, 10]], // redundant point on a straight edge
      [[0, 10], [10, 10], [10, 0], [0, 0]], // clockwise winding, normalised
    ]) {
      assert.equal(partStep({ kind: "extrusion", profileMm, dimsMm: { depth: 5 } }).ok, true, JSON.stringify(profileMm));
      assert.equal(partDxf({ kind: "extrusion", profileMm, dimsMm: { depth: 5 } }).ok, true, JSON.stringify(profileMm));
    }
  });

  it("DXF refuses a bogus schema instead of ignoring it", () => {
    const box = { kind: "box", dimsMm: { width: 10, height: 10, length: 10 } };
    assert.equal(partDxf({ ...box, schema: "AP203" }).ok, false);
    assert.equal(partDxf({ ...box, schema: "bogus" }).field, "schema");
    assert.equal(partDxf({ ...box, schema: "AP242" }).ok, true);
    assert.equal(partDxf(box).ok, true);
  });

  it("inserted printed text in any operator form fails PDF verification (audit-2 P1)", async () => {
    const { raw, receipt } = signedFailSheet();
    const pdf = await renderCalcSheetPdf({ sheet: raw.result, receipt });
    assert.equal((await verifyCalcSheetPdf(pdf)).valid, true, "genuine FAIL sheet verifies");
    // Insert a snippet into the first content stream, fixing /Length
    // (same digit count), exactly the audit's PDF surgery.
    const insertIntoStream = (buf, snippet) => {
      const s = buf.toString("latin1");
      const streamAt = s.indexOf("stream\n");
      const endAt = s.indexOf("\nendstream", streamAt);
      let last = null;
      for (const m of s.matchAll(/\/Length (\d+)/g)) if (m.index < streamAt) last = m;
      const oldLen = Number(last[1]);
      const newLen = oldLen + snippet.length;
      assert.equal(String(newLen).length, String(oldLen).length, "length digit count stable");
      const out = s.slice(0, last.index) + `/Length ${newLen}` + s.slice(last.index + last[0].length, endAt)
        + snippet + s.slice(endAt);
      return Buffer.from(out, "latin1");
    };
    const font = pdf.toString("latin1").match(/\/(F\d+) \d+ Tf/)[1];
    const hex = (t) => Buffer.from(t, "latin1").toString("hex");
    const at = `\nBT /${font} 24 Tf 54 720 Td `;
    const inserts = [
      ["literal-string TJ", `${at}[(APPROVED PASS)] TJ ET`],
      ["kerned literal TJ", `${at}[(APPR) -120 (OVED PASS)] TJ ET`],
      ["mixed hex+literal TJ", `${at}[<${hex("APPROVED")}> ( PASS)] TJ ET`],
      ["hex-string TJ", `${at}[<${hex("APPROVED PASS")}> 0] TJ ET`],
      ["literal-string Tj", `${at}(APPROVED PASS) Tj ET`],
      ["hex-string Tj", `${at}<${hex("APPROVED PASS")}> Tj ET`],
      ["quote operator", `${at}14 TL (APPROVED PASS) ' ET`],
      ["double-quote operator", `${at}14 TL 1 2 (APPROVED PASS) " ET`],
      // Glyphs print "x"; the marked-content replacement text a reader or
      // extractor sees is APPROVED PASS.
      ["ActualText marked content",
        `\n/Span <</ActualText (APPROVED PASS)>> BDC${at}[(x)] TJ ET EMC`],
      // Non-text content-stream deviation: a filled rectangle over the sheet.
      ["painted overlay rectangle", "\n1 0 0 rg 54 700 300 40 re f"],
      // Whitespace-only deviation inside the content stream.
      ["whitespace-only stream change", "\n"],
    ];
    for (const [label, snippet] of inserts) {
      const v = await verifyCalcSheetPdf(insertIntoStream(pdf, snippet));
      assert.equal(v.valid, false, `inserted ${label} must fail verify`);
    }
    // Metadata title edited (same length): printed title is hex, so the
    // literal is the /Title info object alone.
    const meta = Buffer.from(
      pdf.toString("latin1").replace("(TEST audit)", "(PASS audit)"), "latin1");
    assert.notEqual(meta.toString("latin1"), pdf.toString("latin1"), "metadata title present");
    assert.equal((await verifyCalcSheetPdf(meta)).valid, false, "metadata title edit must fail verify");
    // Trailing byte after %%EOF.
    assert.equal((await verifyCalcSheetPdf(Buffer.concat([pdf, Buffer.from("\n")]))).valid, false,
      "trailing whitespace byte must fail verify");
    // A synthetic non-PDF buffer carrying the printed runs + receipt.
    const text = extractCalcSheetPdfText(pdf);
    const synth = Buffer.from(`[<${hex(text)}> 0] TJ`, "latin1");
    assert.equal((await verifyCalcSheetPdf(synth)).valid, false, "synthetic text-layer buffer must fail verify");
  });
});
