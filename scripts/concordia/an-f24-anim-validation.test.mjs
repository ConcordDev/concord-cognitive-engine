import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { validateAnimation, validationReport }
  from "../../server/lib/concordia-anim-validation.js";
import { buildMatrix } from "./anim-coverage-matrix.mjs";
const manifest = JSON.parse(read("docs/concordia/mixamo-clips-manifest.json"));
const names = Array.isArray(manifest) ? manifest
  : (manifest.clips ?? Object.keys(manifest));
const clipNames = names.map((c) => typeof c === "string" ? c : c.name)
  .filter(Boolean);
describe("AN-F24 animation validation", () => {
  it("validates the real AN-05 matrix against the real manifest", () => {
    const matrix = buildMatrix(clipNames);
    const v = validateAnimation({ rows: matrix.rows,
      manifestClips: clipNames });
    assert.equal(v.reconciles, true);
    assert.equal(v.total, matrix.total);
    assert.equal(v.broken.length, matrix.broken.length);
    assert.match(validationReport(v), /proof-blocked-editor/);
  });
  it("broken mapping fails; missing is named gap not failure", () => {
    const v = validateAnimation({ manifestClips: ["Idle"],
      rows: [{ verb: "wave", clip: "Wave" }, { verb: "bow", clip: null },
        { verb: "stand", clip: "Idle" }] });
    assert.equal(v.ok, false);
    assert.equal(v.broken[0].verb, "wave");
    assert.deepEqual(v.missing, ["bow"]);
    const okOnly = validateAnimation({ manifestClips: ["Idle"],
      rows: [{ verb: "bow", clip: null }, { verb: "stand", clip: "Idle" }] });
    assert.equal(okOnly.ok, true);
  });
  it("mapped clip absent from controller text reported unreferenced", () => {
    const ctrl = read("apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/ConcordiaLocomotion.controller");
    const v = validateAnimation({ manifestClips: ["Idle", "NoSuchStateClip"],
      controllerTexts: [ctrl],
      rows: [{ verb: "stand", clip: "Idle" },
        { verb: "x", clip: "NoSuchStateClip" }] });
    assert.ok(v.unreferenced.some((u) => u.clip === "NoSuchStateClip"));
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AnimValidationPass, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.anim\.validationPass': false/);
  });
});
