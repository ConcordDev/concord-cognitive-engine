import { test } from "node:test";
import assert from "node:assert/strict";
import {
  unifiedCatalog, lensCatalog, knowledgeCatalog, listPacks, getPack,
  definePack, evaluatePack, verifyReceipt, normalizeStandardKey,
} from "../lib/conkay/standards/index.js";
import { STANDARDS } from "../lib/conkay/knowledge/standards.js";

test("catalog merge counts are counted at source (6 lens + 40 knowledge = 46, no duplicates)", () => {
  const lens = lensCatalog();
  const knowledge = knowledgeCatalog();
  // Source-of-truth counts, not copies: knowledge straight from its module.
  assert.equal(knowledge.length, Object.keys(STANDARDS).length);
  const merged = unifiedCatalog();
  assert.equal(merged.counts.standardsLens, lens.length);
  assert.equal(merged.counts.conkayKnowledge, knowledge.length);
  assert.equal(merged.counts.merged, lens.length + knowledge.length - merged.counts.duplicatesMerged);
  assert.equal(merged.entries.length, merged.counts.merged);
  // Current snapshot of the two repo catalogs.
  assert.deepEqual(merged.counts, { standardsLens: 6, conkayKnowledge: 40, merged: 46, duplicatesMerged: 0 });
  // Provenance on every entry, naming its source file.
  for (const e of merged.entries) {
    assert.ok(e.provenance.length >= 1, e.id);
    assert.match(e.provenance[0].path, /^server\/(domains\/standards|lib\/conkay\/knowledge\/standards)\.js$/);
  }
  const aci = merged.entries.find((e) => e.id === "ACI318");
  assert.equal(aci.editionYear, 2019);
  assert.deepEqual(aci.jurisdictions, ["US"]);
  assert.ok(aci.rules.some((r) => r.check === "cover_minimum"));
  const d638 = merged.entries.find((e) => e.id === "ASTM D638");
  assert.equal(d638.editionYear, null); // not recorded in source — not invented
  assert.equal(d638.jurisdictions, null);
  assert.ok(d638.verified);
});

test("dedupe merges a duplicate designation across sources, keeping both provenances", () => {
  const lens = lensCatalog();
  const dup = { ...knowledgeCatalog()[0], key: normalizeStandardKey("ACI 318"), id: "ACI 318" };
  const merged = unifiedCatalog({ lens, knowledge: [dup] });
  assert.equal(merged.counts.duplicatesMerged, 1);
  assert.equal(merged.counts.merged, lens.length);
  const aci = merged.entries.find((e) => e.key === "ACI318");
  assert.equal(aci.provenance.length, 2);
  assert.ok(aci.conflicts?.some((c) => c.field === "title")); // disagreement recorded, not resolved silently
});

test("built-in packs pin edition/jurisdiction from the source catalogs", () => {
  const packs = listPacks();
  const aci = getPack("aci318-2019-us");
  assert.equal(aci.edition, "2019");
  assert.equal(aci.jurisdiction, "US");
  assert.ok(getPack("ec2-2004-eu"));
  assert.ok(getPack("nfpa70-2023-us"));
  const knowledge = getPack("conkay-verified-test-standards");
  assert.equal(knowledge.clauses.length, Object.keys(STANDARDS).length);
  assert.ok(knowledge.clauses.every((c) => c.kind === "citation-only"));
  assert.match(knowledge.edition, /not recorded in source/);
  const screening = getPack("conkay-solver-screening");
  assert.equal(screening.kind, "solver-screening");
  assert.match(screening.edition, /no code edition claimed/);
  assert.deepEqual(
    screening.clauses.map((c) => c.check),
    ["structural.buckling", "structural.plate-bending", "vessel.pressure", "joint.bolt-shear"],
  );
  assert.ok(packs.length >= 8);
});

test("definePack refuses invented editions, rules, standards and unlabelled solver mappings", () => {
  assert.throws(() => definePack({
    id: "x", standardId: "ACI318", edition: 2099, jurisdiction: "US",
    clauses: [{ id: "c", kind: "citation-only", standardId: "ACI318", section: "9.6.1" }],
  }), /does not match the ACI 318 edition recorded/);
  assert.throws(() => definePack({
    id: "x", standardId: "ACI318", edition: 2019, jurisdiction: "US",
    clauses: [{ id: "c", kind: "threshold", standardId: "ACI318", rule: "invented_rule" }],
  }), /make it citation-only instead of inventing a threshold/);
  assert.throws(() => definePack({
    id: "x", edition: "1", jurisdiction: "US",
    clauses: [{ id: "c", kind: "citation-only", standardId: "ASME BPVC" }],
  }), /in neither source catalog/);
  assert.throws(() => definePack({
    id: "x", standardId: "AISC360", edition: 2022, jurisdiction: "US",
    clauses: [{ id: "c", kind: "solver-step", standardId: "AISC360", section: "F2", check: "structural.plate-bending" }],
  }), /needs a mappingNote/);
});

test("coded threshold clause evaluates PASS / FAIL / NOT_CHECKED from lens rules", () => {
  const pass = evaluatePack("aci318-2019-us", { values: { coverMm: 50, fcMpa: 30 } });
  assert.equal(pass.clauses.find((c) => c.id.includes("cover_minimum")).status, "PASS");
  assert.equal(pass.clauses.find((c) => c.id.includes("compressive_strength")).status, "PASS");
  // 9.6.1 has no coded rule: citation-only, so the pack cannot plain-PASS.
  assert.equal(pass.clauses.find((c) => c.section === "9.6.1").status, "CITATION_ONLY");
  assert.equal(pass.verdict, "PASS_WITH_CITATION_ONLY");

  const fail = evaluatePack("aci318-2019-us", { values: { coverMm: 20, fcMpa: 30 } });
  assert.equal(fail.clauses.find((c) => c.id.includes("cover_minimum")).status, "FAIL");
  assert.equal(fail.verdict, "FAIL");
  assert.match(fail.clauses.find((c) => c.id.includes("cover_minimum")).evidence.expected, /40 mm/);

  const missing = evaluatePack("aci318-2019-us", { values: {} });
  assert.equal(missing.clauses.find((c) => c.id.includes("cover_minimum")).status, "NOT_CHECKED");
  assert.equal(missing.verdict, "INCOMPLETE");
});

test("citation-only never passes, whatever values are supplied", () => {
  const r = evaluatePack("conkay-verified-test-standards", {
    values: { passed: true, coverMm: 9999, gfciProtected: true },
  });
  assert.ok(r.clauses.every((c) => c.status === "CITATION_ONLY"));
  assert.equal(r.counts.PASS, 0);
  assert.equal(r.verdict, "CITATION_ONLY");
  // Same inside a mixed pack: AISC F2/D2 stay citation-only even when the
  // coded J3 clauses pass.
  const aisc = evaluatePack("aisc360-2022-us", {
    values: { boltSpacingRatio: 3 },
    chainSteps: [{ id: "bolts", check: "joint.bolt-shear", material: "astm-a325",
      inputs: { load: "5000 N", boltDiameter: "10 mm", bolts: 4 } }],
  });
  assert.equal(aisc.clauses.find((c) => c.section === "F2").status, "CITATION_ONLY");
  assert.equal(aisc.clauses.find((c) => c.section === "D2").status, "CITATION_ONLY");
  assert.equal(aisc.clauses.find((c) => c.id.includes("bolt_spacing")).status, "PASS");
  assert.equal(aisc.clauses.find((c) => c.id.includes("joint.bolt-shear")).status, "PASS");
  assert.equal(aisc.verdict, "PASS_WITH_CITATION_ONLY");
});

test("solver-step clauses evaluate against real chain margins (buckling/bending/pressure)", () => {
  const steps = (load) => [
    { id: "col", check: "structural.buckling", material: "steel-a36",
      inputs: { load, length: "1000 mm", width: "100 mm", thickness: "10 mm" } },
    { id: "bend", check: "structural.plate-bending", material: "steel-a36",
      inputs: { load: "500 N", span: "100 mm", width: "100 mm", thickness: "10 mm" } },
    { id: "vessel", check: "vessel.pressure", material: "steel-a36",
      inputs: { pressure: "1 MPa", innerRadius: "100 mm", wallThickness: "5 mm" } },
    { id: "bolts", check: "joint.bolt-shear", material: "astm-a325",
      inputs: { load: "5000 N", boltDiameter: "10 mm", bolts: 4 } },
  ];
  const pass = evaluatePack("conkay-solver-screening", { chainSteps: steps("5000 N") });
  assert.ok(pass.clauses.every((c) => c.status === "PASS"), JSON.stringify(pass.clauses));
  assert.equal(pass.verdict, "PASS"); // every clause coded and passed
  const buckling = pass.clauses.find((c) => c.check === "structural.buckling");
  assert.ok(buckling.evidence.margins[0].utilization < 1);
  assert.match(buckling.reference, /Euler/);

  const fail = evaluatePack("conkay-solver-screening", { chainSteps: steps("50000 N") });
  assert.equal(fail.clauses.find((c) => c.check === "structural.buckling").status, "FAIL");
  assert.equal(fail.verdict, "FAIL");

  const none = evaluatePack("conkay-solver-screening", {});
  assert.ok(none.clauses.every((c) => c.status === "NOT_CHECKED"));
  assert.equal(none.verdict, "INCOMPLETE");
});

test("receipt pins edition, jurisdiction, clause ids and a verifiable digest", () => {
  const r = evaluatePack("aci318-2019-us", { values: { coverMm: 50, fcMpa: 30 } });
  assert.equal(r.receipt.edition, "2019");
  assert.equal(r.receipt.jurisdiction, "US");
  assert.equal(r.receipt.packId, "aci318-2019-us");
  assert.deepEqual(r.receipt.clauseIds, r.clauses.map((c) => c.id));
  assert.match(r.receipt.digest, /^[0-9a-f]{64}$/);
  assert.equal(verifyReceipt(r.receipt), true);
  // Deterministic: same inputs, same digest.
  const again = evaluatePack("aci318-2019-us", { values: { coverMm: 50, fcMpa: 30 } });
  assert.equal(again.receipt.digest, r.receipt.digest);
  // Tampering with a status or the edition breaks verification.
  const tampered = structuredClone(r.receipt);
  tampered.clauses[0].status = "FAIL";
  assert.equal(verifyReceipt(tampered), false);
  const reEditioned = structuredClone(r.receipt);
  reEditioned.edition = "2099";
  assert.equal(verifyReceipt(reEditioned), false);
});

test("adversarial: omitting pack standardId cannot invent an edition over cited clauses", () => {
  assert.throws(() => definePack({
    id: "fake", edition: "2099", jurisdiction: "Mars",
    clauses: [{ id: "c", kind: "citation-only", standardId: "AISC360", section: "J3" }],
  }), /does not match the AISC 360 edition recorded/);
  assert.throws(() => definePack({
    id: "fake", edition: "2022", jurisdiction: "Mars",
    clauses: [{ id: "c", kind: "citation-only", standardId: "AISC360", section: "J3" }],
  }), /jurisdiction Mars is not recorded/);
});

test("adversarial: solver-step ERROR / NaN / inconsistent margins are NOT_CHECKED, never PASS", () => {
  const step = (over) => ({ steps: [{ id: "b", check: "structural.buckling", status: "PASS",
    margins: [{ demand: 1, capacity: 2, utilization: 0.5 }], outputs: {}, ...over }] });
  const clause = (chainResult) =>
    evaluatePack("conkay-solver-screening", { chainResult }).clauses[0];
  assert.equal(clause(step({})).status, "PASS"); // sane control
  assert.equal(clause(step({ status: "ERROR" })).status, "NOT_CHECKED");
  assert.equal(clause(step({ status: "NOT_COMPUTED" })).status, "NOT_CHECKED");
  assert.equal(clause(step({ margins: [{ demand: NaN, capacity: 2, utilization: NaN }] })).status, "NOT_CHECKED");
  // Utilization that contradicts demand/capacity is not evidence.
  assert.equal(clause(step({ margins: [{ demand: 100, capacity: 1, utilization: 0.5 }] })).status, "NOT_CHECKED");
  assert.equal(clause(step({ margins: [{ demand: -1, capacity: 2, utilization: -0.5 }] })).status, "NOT_CHECKED");
  // A FAIL step fails the clause even with benign-looking margins.
  assert.equal(clause(step({ status: "FAIL" })).status, "FAIL");
});

test("adversarial: NaN threshold value is NOT_CHECKED, not a NaN comparison verdict", () => {
  const r = evaluatePack("ibc-2021-us", { values: { stairWidthIn: NaN } });
  assert.equal(r.clauses.find((c) => c.kind === "threshold").status, "NOT_CHECKED");
  assert.notEqual(r.verdict, "PASS");
});
