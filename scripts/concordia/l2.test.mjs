// P0-10 pin — slice L2 (Aura tests) landed; EditMode inventory.
// Acceptance: EditMode >=126 tests green in CI. Green is
// proof-blocked-runner (no Unity here). What headless can prove:
// the suite exists, is wired (asmdefs parse, Editor platform,
// UNITY_INCLUDE_TESTS, nunit reference), every test file carries its
// .meta (Unity identity), and the counted inventory reaches the
// acceptance floor on a stated basis:
//   basis = [Test] methods (113) + [TestCase] rows (19) + [UnityTest]
//   in the EditMode assembly (4) = 136 counted cases at batch-1 time.
// TestCase rows on a [Test] method expand it; counting both is the
// conservative floor only if every TestCase sits on its own method —
// so this pin asserts methods+unity >= 117 and expanded >= 126
// separately, and prints both. It does NOT claim any test passes.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const TESTS = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia/Tests");
const csFiles = (d) => fs.readdirSync(d).filter((f) => f.endsWith(".cs")).map((f) => path.join(d, f));
const count = (files, re) => files.reduce((n, f) =>
  n + (fs.readFileSync(f, "utf8").match(re) || []).length, 0);

describe("P0-10 slice L2 test inventory", () => {
  const edit = csFiles(path.join(TESTS, "EditMode"));
  const play = csFiles(path.join(TESTS, "PlayMode"));
  it("EditMode + PlayMode assemblies are wired", () => {
    const em = JSON.parse(fs.readFileSync(path.join(TESTS, "EditMode/Concordia.Tests.EditMode.asmdef"), "utf8"));
    assert.equal(em.name, "Concordia.Tests.EditMode");
    assert.deepEqual(em.includePlatforms, ["Editor"]);
    assert.ok(em.defineConstraints.includes("UNITY_INCLUDE_TESTS"));
    assert.ok(em.precompiledReferences.includes("nunit.framework.dll"));
    assert.ok(em.references.includes("Concordia.Runtime"));
    const pm = JSON.parse(fs.readFileSync(path.join(TESTS, "PlayMode/Concordia.Tests.PlayMode.asmdef"), "utf8"));
    assert.equal(pm.name, "Concordia.Tests.PlayMode");
    assert.ok(pm.references.includes("UnityEngine.TestRunner"));
  });
  it("every test file carries its .meta and a namespace", () => {
    for (const f of [...edit, ...play]) {
      assert.ok(fs.existsSync(`${f}.meta`), `${path.basename(f)}.meta`);
      assert.match(fs.readFileSync(f, "utf8"), /namespace\s+Concordia\.Tests/, path.basename(f));
    }
  });
  it("counted inventory reaches the >=126 acceptance floor (basis in header)", () => {
    const methods = count(edit, /\[Test\]/g);
    const cases = count(edit, /\[TestCase\(/g);
    const unity = count(edit, /\[UnityTest\]/g);
    console.log(`EditMode inventory: [Test]=${methods} [TestCase]=${cases} [UnityTest]=${unity} expanded=${methods + cases + unity}`);
    assert.ok(methods >= 113, `methods ${methods}`);
    assert.ok(methods + cases + unity >= 126, `expanded ${methods + cases + unity} < 126`);
    assert.ok(play.length >= 3, "PlayMode proof files present");
  });
});
