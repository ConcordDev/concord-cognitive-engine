// ConKay Phase 2 lane B — Concordia inhabit (NEXT-GEN-AUDIT item 5).
// Pins: scale calc, manifest hash + unverified refusal, round-trip
// revision/verdict invalidation, stress label separation. Real seams
// exercised: openDesign solvers, build/edit applyEdits, compose runChain,
// designIrToGlb, world runDistrictStressTest.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  HUMAN_SCALE, walkInsideCheck, gameMaterialFor,
  buildSpawnManifest, verifyManifestHash,
  createArtifact, beginEdit, roundTripEdit,
  runInWorldStress, verifyStressReceipt, GAME_LOAD_LABEL,
  solveDesignSnapshot, defaultSolve,
} from "../lib/conkay/inhabit/index.js";

const hut = {
  designId: "dsg_hut", revision: 3, name: "Timber hut",
  envelopeM: { widthM: 4, depthM: 3, heightM: 2.6 },
  envelopeSource: "stated test envelope",
  massKg: 850, massSource: "stated test mass",
  verdict: { status: "PASS", summary: { runs: 5, pass: 5, fail: 0 }, note: "verbatim" },
  material: "douglas-fir", floors: 1,
  openings: { door: { widthM: 0.9, heightM: 2.05 }, ceilingHeightM: 2.4 },
  worldId: "world_1", position: { x: 10, y: 0, z: -4 },
};

// ------------------------------------------------------------- scale ---

test("scale: hut clears human scale, ratios computed against labelled assumptions", () => {
  const s = walkInsideCheck({ envelopeM: hut.envelopeM, openings: hut.openings });
  assert.equal(s.ok, true);
  assert.equal(s.classification, "walk-inside");
  assert.equal(s.trueScale, true);
  assert.equal(s.ratios.heightVsPerson, Math.round((2.6 / HUMAN_SCALE.heightM) * 1000) / 1000);
  assert.equal(s.checks.find((c) => c.name === "door-width").status, "pass");
  assert.equal(s.checks.find((c) => c.name === "headroom").actualM, 2.4);
  assert.match(s.human.basis, /not a code-compliance/);
});

test("scale: bracket-sized design is inspect-only at true scale, never silently scaled up", () => {
  const s = walkInsideCheck({ envelopeM: { widthM: 0.2, depthM: 0.1, heightM: 0.006 } });
  assert.equal(s.classification, "inspect-only");
  assert.match(s.label, /INSPECT-ONLY/);
  assert.equal(s.displayEnvelopeM.heightM, 0.006);
});

test("scale: unstated door is unknown, not invented; big envelope is only potentially walk-inside", () => {
  const s = walkInsideCheck({ envelopeM: { widthM: 6, depthM: 5, heightM: 3.2 } });
  assert.equal(s.classification, "potentially-walk-inside-openings-unknown");
  assert.equal(s.door, null);
  assert.equal(s.checks.find((c) => c.name === "door-width").status, "unknown");
  assert.match(s.headroom.source, /upper bound/);
});

test("scale: display scale is labelled not-true-scale and true classification still reported", () => {
  const s = walkInsideCheck({
    envelopeM: { widthM: 0.4, depthM: 0.3, heightM: 0.26 },
    openings: { door: { widthM: 0.09, heightM: 0.205 }, ceilingHeightM: 0.24 },
    displayScale: 10,
  });
  assert.equal(s.classification, "inspect-only");
  assert.equal(s.displayClassification, "walk-inside");
  assert.match(s.displayLabel, /NOT TRUE SCALE/);
  assert.equal(s.displayEnvelopeM.heightM, 2.6);
});

test("scale: invalid envelope refuses instead of inventing dimensions", () => {
  assert.equal(walkInsideCheck({ envelopeM: { widthM: 4, depthM: 3 } }).ok, false);
  assert.equal(walkInsideCheck({ envelopeM: { widthM: 4, depthM: 3, heightM: 0 } }).ok, false);
});

// ---------------------------------------------------------- manifest ---

test("manifest: binds id/rev/envelope/mass/verdict/glb and world row; hash deterministic + tamper-evident", () => {
  const input = { ...hut, glb: { ref: "conkay-glb:sha256:abc", sha256: "abc", bytes: 1234, units: "mm" } };
  const a = buildSpawnManifest(input);
  const b = buildSpawnManifest(JSON.parse(JSON.stringify(input)));
  assert.equal(a.ok, true, JSON.stringify(a));
  const m = a.manifest;
  assert.equal(m.artifactId, "dsg_hut");
  assert.equal(m.revision, 3);
  assert.deepEqual(m.envelopeM, { widthM: 4, depthM: 3, heightM: 2.6 });
  assert.equal(m.massKg, 850);
  assert.deepEqual(m.engineeringVerdict, hut.verdict);
  assert.equal(m.glb.metersPerUnit, 0.001);
  assert.equal(m.worldBuilding.building_type, "conkay-design");
  assert.equal(m.worldBuilding.archetype, null);
  assert.equal(m.worldBuilding.width, 4);
  assert.equal(m.worldBuilding.state, "standing");
  assert.equal(m.worldBuilding.material, "wood"); // douglas-fir mapped, labelled
  assert.match(m.gameMaterialSource, /game-load approximation/);
  assert.equal(m.manifestHash, b.manifest.manifestHash);
  assert.equal(verifyManifestHash(m), true);
  const tampered = JSON.parse(JSON.stringify(m));
  tampered.engineeringVerdict.status = "FAIL";
  assert.equal(verifyManifestHash(tampered), false);
  const tampered2 = JSON.parse(JSON.stringify(m));
  tampered2.massKg = 1;
  assert.equal(verifyManifestHash(tampered2), false);
});

test("manifest: unverified designs refuse labelled (missing / NOT_COMPUTED / ERROR / stale)", () => {
  for (const verdict of [null, { status: "NOT_COMPUTED" }, { status: "ERROR" }, { status: "PASS", stale: true }, { status: "PASS", withdrawn: true }]) {
    const r = buildSpawnManifest({ ...hut, verdict });
    assert.equal(r.ok, false, JSON.stringify(verdict));
    assert.equal(r.error, "design_unverified");
    assert.match(r.label, /UNVERIFIED/);
  }
});

test("manifest: FAIL is verified-and-failed — spawns labelled as damaged, verdict verbatim", () => {
  const verdict = { status: "FAIL", failing: [{ solver: "structural.frame", target: "beam" }] };
  const r = buildSpawnManifest({ ...hut, verdict });
  assert.equal(r.ok, true);
  assert.equal(r.manifest.verdictClass, "verified-fail");
  assert.match(r.manifest.verdictLabel, /ENGINEERING VERDICT: FAIL/);
  assert.equal(r.manifest.worldBuilding.state, "damaged");
  assert.deepEqual(r.manifest.engineeringVerdict, verdict);
});

test("manifest: no GLB / no mass are labelled absences, not filled in", () => {
  const r = buildSpawnManifest({ ...hut, massKg: null });
  assert.equal(r.ok, true);
  assert.equal(r.manifest.glb, null);
  assert.ok(r.manifest.labels.some((l) => /NO GLB/.test(l)));
  assert.ok(r.manifest.labels.some((l) => /MASS NOT COMPUTED/.test(l)));
});

// -------------------------------------------------------- round-trip ---

test("round-trip: same artifact id, revision increments, stale verdict withdrawn before re-solve", async () => {
  const made = createArtifact(hut);
  assert.equal(made.ok, true);
  const artifact = made.artifact;
  let withdrawnSeen = null;
  const solve = async ({ revision }) => {
    assert.equal(revision, 4);
    return {
      ok: true,
      envelopeM: { widthM: 4, depthM: 3, heightM: 3.1 },
      envelopeSource: "mock solver",
      massKg: 920, massSource: "mock solver",
      verdict: { status: "PASS", summary: { runs: 5, pass: 5 } },
      applied: [{ id: "roof:geometry.height", from: "2.6 m", to: "3.1 m" }],
      // no glb returned: previous mesh must be withdrawn, not carried
    };
  };
  const r = await roundTripEdit(artifact, { text: "make the roof taller", edits: [{ id: "roof:geometry.height", value: "3.1 m" }] }, {
    solve,
    onWithdrawn: (w) => { withdrawnSeen = w; },
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  // Withdrawal happened, and it carried no quotable verdict/manifest.
  assert.ok(withdrawnSeen);
  assert.equal(withdrawnSeen.verdict, null);
  assert.equal(withdrawnSeen.verdictState, "withdrawn-pending-resolve");
  assert.equal(withdrawnSeen.manifest, null);
  assert.equal(withdrawnSeen.previousVerdict.status, "PASS");
  assert.equal(withdrawnSeen.previousVerdict.withdrawn, true);
  // Same artifact, next revision, fresh verdict + manifest hash.
  assert.equal(r.artifact.artifactId, artifact.artifactId);
  assert.equal(r.artifact.designId, artifact.designId);
  assert.equal(r.artifact.revision, 4);
  assert.equal(r.artifact.verdictState, "current");
  assert.equal(r.artifact.envelopeM.heightM, 3.1);
  assert.equal(r.artifact.glb, null);
  assert.notEqual(r.artifact.manifest.manifestHash, artifact.manifest.manifestHash);
  assert.equal(verifyManifestHash(r.artifact.manifest), true);
  assert.equal(r.artifact.history.length, 1);
  assert.equal(r.artifact.history[0].verdictBefore, "PASS");
});

test("round-trip: solver refusal leaves the artifact unchanged, verdict restored", async () => {
  const artifact = createArtifact(hut).artifact;
  const r = await roundTripEdit(artifact, { text: "make it float" }, {
    solve: async () => ({ ok: false, error: "planner_seam_required", message: "no" }),
  });
  assert.equal(r.ok, false);
  assert.equal(r.artifact, artifact);
  assert.equal(r.artifact.revision, 3);
  assert.equal(r.artifact.verdict.status, "PASS");
  assert.match(r.label, /EDIT REFUSED/);
});

test("round-trip: re-solve to NOT_COMPUTED updates revision but manifest refuses labelled", async () => {
  const artifact = createArtifact(hut).artifact;
  const r = await roundTripEdit(artifact, { edits: [{ id: "x", value: "1 m" }] }, {
    solve: async () => ({ ok: true, envelopeM: hut.envelopeM, massKg: null, verdict: { status: "NOT_COMPUTED", reason: "kernel absent" } }),
  });
  assert.equal(r.ok, true);
  assert.equal(r.artifact.revision, 4);
  assert.equal(r.artifact.manifest, null);
  assert.equal(r.manifestRefusal.error, "design_unverified");
  assert.match(r.label, /UNVERIFIED/);
});

test("beginEdit: empty intent refuses; withdrawn state cannot be stressed", () => {
  const artifact = createArtifact(hut).artifact;
  assert.equal(beginEdit(artifact, {}).ok, false);
  const begun = beginEdit(artifact, { text: "taller" });
  assert.equal(begun.ok, true);
  const s = runInWorldStress(begun.withdrawn, { scenario: "earthquake", magnitude: 6 });
  assert.equal(s.ok, false);
  assert.equal(s.error, "design_unverified");
});

// ------------------------------------------------- real solver seams ---

const plateIr = (height = "6 mm") => ({
  design: { id: "plate", name: "Steel plate" },
  nodes: [{ id: "p", kind: "Part", name: "plate", material: "steel-a36", geometry: { shape: "box", length: "200 mm", width: "100 mm", height } }],
  edges: [],
});

test("real seam: solveDesignSnapshot derives verdict/envelope/mass/GLB from the solvers", async () => {
  const snap = await solveDesignSnapshot(plateIr(), { designId: "dsg_plate", revision: 0 });
  assert.equal(snap.ok, true, JSON.stringify(snap));
  assert.equal(snap.verdict.status, "PASS");
  assert.ok(snap.verdict.summary.runs >= 1);
  assert.deepEqual(snap.envelopeM, { widthM: 0.2, depthM: 0.1, heightM: 0.006 });
  assert.ok(Math.abs(snap.massKg - 0.942) < 0.001, `mass ${snap.massKg}`);
  assert.match(snap.glb.ref, /^conkay-glb:sha256:[0-9a-f]{64}$/);
  assert.equal(snap.glb.units, "mm");
  assert.ok(snap.glb.bytes > 0);
  // Same IR -> same content-addressed GLB ref.
  const again = await solveDesignSnapshot(plateIr(), { designId: "dsg_plate", revision: 0 });
  assert.equal(again.glb.ref, snap.glb.ref);
});

test("real seam: defaultSolve parameter edit re-solves (mass doubles with thickness); text-only refuses", async () => {
  const r = await defaultSolve({ ir: plateIr(), intent: { edits: [{ id: "p:geometry.height", value: "12 mm" }] } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.envelopeM.heightM, 0.012);
  assert.ok(Math.abs(r.massKg - 1.884) < 0.002, `mass ${r.massKg}`);
  assert.equal(r.applied[0].to, "12 mm");

  const text = await defaultSolve({ ir: plateIr(), intent: { text: "make it thicker" } });
  assert.equal(text.ok, false);
  assert.equal(text.error, "planner_seam_required");

  const bad = await defaultSolve({ ir: plateIr(), intent: { edits: [{ id: "nope", value: "1 m" }] } });
  assert.equal(bad.ok, false);
  assert.equal(bad.error, "edit_refused");
});

test("real seam: round-trip over the default solver, plate artifact end to end", async () => {
  const snap = await solveDesignSnapshot(plateIr(), { designId: "dsg_plate", revision: 0 });
  const made = createArtifact({
    designId: "dsg_plate", revision: 0, name: "Steel plate", ir: plateIr(),
    envelopeM: snap.envelopeM, envelopeSource: snap.envelopeSource,
    massKg: snap.massKg, massSource: snap.massSource,
    verdict: snap.verdict, glb: snap.glb, material: snap.material,
  });
  assert.equal(made.ok, true, JSON.stringify(made));
  assert.equal(made.artifact.manifest.scale.classification, "inspect-only");
  const r = await roundTripEdit(made.artifact, { text: "double the thickness", edits: [{ id: "p:geometry.height", value: "12 mm" }] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.artifact.artifactId, "dsg_plate");
  assert.equal(r.artifact.revision, 1);
  assert.ok(Math.abs(r.artifact.massKg - 1.884) < 0.002);
  assert.notEqual(r.artifact.glb.ref, made.artifact.glb.ref); // regenerated, not stale
});

test("real seam: compose chain re-solve verdict via defaultSolve chainSteps", async () => {
  const r = await defaultSolve({
    intent: {
      chainSteps: [{ id: "plate", check: "geometry.plate-mass", material: "steel-a36", inputs: { length: "200 mm", width: "100 mm", thickness: "6 mm", holes: 0, holeDiameter: "10 mm" } }],
    },
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.verdict.status, "PASS");
  assert.match(r.verdict.source, /runChain/);
});

// ------------------------------------------------------------- stress ---

test("stress: game-load failure and engineering PASS coexist, labelled and unmerged", () => {
  const artifact = createArtifact(hut).artifact;
  const r = runInWorldStress(artifact, { scenario: "earthquake", magnitude: 9 });
  assert.equal(r.ok, true, JSON.stringify(r));
  const receipt = r.receipt;
  assert.equal(receipt.label, GAME_LOAD_LABEL);
  assert.match(receipt.gameLoad.label, /NOT an engineering verdict/);
  assert.equal(receipt.gameLoad.status, "failed"); // wood hut, magnitude 9 game model
  assert.equal(receipt.gameLoad.gameMaterial, "wood");
  assert.equal("verdict" in receipt.gameLoad, false);
  assert.deepEqual(receipt.engineeringVerdict, hut.verdict);
  assert.equal(receipt.engineeringVerdictStatus, "PASS");
  assert.match(receipt.separation, /Neither overrides the other/);
  assert.equal(receipt.manifestHash, artifact.manifest.manifestHash);
  assert.equal(verifyStressReceipt(receipt), true);
  // Deterministic: same inputs, same receipt hash.
  const again = runInWorldStress(artifact, { scenario: "earthquake", magnitude: 9 });
  assert.equal(again.receipt.receiptHash, receipt.receiptHash);
  // Tampering with either side breaks the hash.
  const tampered = JSON.parse(JSON.stringify(receipt));
  tampered.engineeringVerdict.status = "FAIL";
  assert.equal(verifyStressReceipt(tampered), false);
});

test("stress: receipt verdict is a clone — mutating it cannot rewrite the artifact", () => {
  const artifact = createArtifact(hut).artifact;
  const receipt = runInWorldStress(artifact, { scenario: "hurricane", magnitude: 2 }).receipt;
  receipt.engineeringVerdict.status = "FAIL";
  assert.equal(artifact.verdict.status, "PASS");
});

test("stress: unknown game material and bad scenario refuse labelled; floors assumption labelled", () => {
  const polymer = createArtifact({ ...hut, designId: "dsg_poly", material: "abs-plastic", gameMaterial: undefined }).artifact;
  const r = runInWorldStress(polymer, { scenario: "earthquake", magnitude: 5 });
  assert.equal(r.ok, false);
  assert.equal(r.error, "unknown_game_material");
  assert.match(r.label, /not invented/);
  assert.equal(gameMaterialFor({ material: "cfrp" }).gameMaterial, null);
  assert.equal(gameMaterialFor({ gameMaterial: "brick" }).gameMaterial, "stone");

  const artifact = createArtifact({ ...hut, floors: undefined }).artifact;
  const bad = runInWorldStress(artifact, { scenario: "meteor", magnitude: 5 });
  assert.equal(bad.ok, false);
  assert.match(bad.label, /GAME-LOAD REFUSED/);
  const okRun = runInWorldStress(artifact, { scenario: "flood", magnitude: 50 });
  assert.equal(okRun.ok, true);
  assert.equal(okRun.receipt.gameLoad.floors, 1);
  assert.match(okRun.receipt.gameLoad.floorsSource, /assumed 1/);
});

test("adversarial: stress refuses every unverified verdict; FAIL may be stressed, labelled", () => {
  const artifact = createArtifact(hut).artifact;
  for (const verdict of [{ status: "NOT_COMPUTED" }, { status: "ERROR" },
    { status: "PASS", stale: true }, { status: "PASS", stale: "true" }, null]) {
    const r = runInWorldStress({ ...artifact, verdict }, { scenario: "flood", magnitude: 10 });
    assert.equal(r.ok, false, JSON.stringify(verdict));
    assert.equal(r.error, "design_unverified");
  }
  const failed = runInWorldStress({ ...artifact, verdict: { status: "FAIL" } },
    { scenario: "flood", magnitude: 10 });
  assert.equal(failed.ok, true);
  assert.equal(failed.receipt.engineeringVerdictClass, "verified-fail");
  assert.match(failed.receipt.gameLoad.label, /GAME-LOAD/);
  assert.notEqual(failed.receipt.gameLoad.status, "PASS"); // game status is never an engineering PASS
});

test("adversarial: negative/boolean mass is labelled not-computed, never carried", () => {
  for (const massKg of [-5, true, "850"]) {
    const r = buildSpawnManifest({ ...hut, massKg });
    assert.equal(r.ok, true);
    assert.equal(r.manifest.massKg, null, JSON.stringify(massKg));
    assert.ok(r.manifest.labels.some((l) => /MASS NOT COMPUTED/.test(l)));
  }
});

test("adversarial: chain re-solve withdraws stale envelope/mass instead of spawning them", async () => {
  const artifact = createArtifact(hut).artifact;
  const r = await roundTripEdit(artifact, {
    chainSteps: [{ id: "plate", check: "geometry.plate-mass", material: "steel-a36",
      inputs: { length: "200 mm", width: "100 mm", thickness: "6 mm" } }],
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.artifact.verdict.status, "PASS");
  assert.equal(r.artifact.envelopeM, null); // old hut envelope does not ride the new revision
  assert.equal(r.artifact.massKg, null);
  assert.equal(r.artifact.manifest, null);
  assert.equal(r.manifestRefusal.error, "invalid_envelope");
});
