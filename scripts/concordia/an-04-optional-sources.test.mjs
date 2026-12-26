
// AN-04 pin: UAL2/KCC importer+mapping tooling ONLY. Q9 undecided:
// no download, no external fetch, plan reports blocked-q9 unless the
// route is explicitly approved as input. Licence class asserted ONLY
// from declared metadata — undeclared licence is unknown/blocked,
// never assumed CC0. Fixtures are TEST metadata, not real packs.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { planOptionalImport, licenceClass } from "./optional-sources.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
// TEST fixture metadata (declared shapes only; no real UAL2/KCC files).
const UAL2_TEST = { source: "UAL2", declaredLicence: "CC0-1.0",
  clips: ["Fixing_Kneeling", "Chopping_Wood"], provenance: "TEST fixture" };
const KCC_TEST = { source: "KCC", clips: ["Ethan_Turn_Left_90"], provenance: "TEST fixture" };
describe("AN-04 optional sources UAL2/KCC tooling", () => {
  it("licence only from declared metadata", () => {
    assert.equal(licenceClass(UAL2_TEST), "CC0");
    assert.equal(licenceClass(KCC_TEST), "unknown-undeclared");
    assert.equal(licenceClass({ declaredLicence: "proprietary" }), "declared-other:proprietary");
    assert.equal(licenceClass(null), "unknown-undeclared");
  });
  it("Q9 gate: unapproved route = blocked plan, mapping still previewable", () => {
    const plan = planOptionalImport(UAL2_TEST,
      { repair: "Fixing_Kneeling", chopping: "Chopping_Wood", cooking: "Cooking_Pot" });
    assert.equal(plan.status, "blocked-q9");
    assert.deepEqual(plan.mapped, ["repair", "chopping"]);
    assert.deepEqual(plan.missing, ["cooking"]); // clip not in declared list
    assert.equal(plan.download, "none-tooling-only");
  });
  it("approved route + declared CC0 = ready-dry-run; undeclared licence blocks", () => {
    const ok = planOptionalImport(UAL2_TEST, { repair: "Fixing_Kneeling" },
      { routeApproved: true });
    assert.equal(ok.status, "ready-dry-run");
    assert.equal(ok.licenceClass, "CC0");
    const blocked = planOptionalImport(KCC_TEST, { turn_left: "Ethan_Turn_Left_90" },
      { routeApproved: true });
    assert.equal(blocked.status, "blocked-licence-undeclared");
  });
  it("tooling contains no network/download code", () => {
    const src = read("scripts/concordia/optional-sources.mjs");
    assert.doesNotMatch(src, /fetch\(|https?:\/\/|child_process|execSync/);
  });
});
