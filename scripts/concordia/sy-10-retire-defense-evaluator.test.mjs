import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { RETIRED, mapLegacyOutcome, defenseRoute }
  from "../../server/lib/concordia-retire-defense-evaluator.js";
function csFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...csFiles(p));
    else if (e.name.endsWith(".cs")) out.push(p);
  }
  return out;
}
describe("SY-10 retire CombatDefenseEvaluator", () => {
  it("zero code callers: symbol absent from all Assets .cs code", () => {
    const hits = [];
    for (const f of csFiles(path.join(U, "Scripts"))) {
      const text = fs.readFileSync(f, "utf8");
      for (const line of text.split("\n")) {
        if (!line.includes("CombatDefenseEvaluator")) continue;
        const t = line.trim();
        if (t.startsWith("//") || t.startsWith("///") || t.startsWith("*"))
          continue; // comments/docs naming the retirement are fine
        hits.push(path.relative(ROOT, f) + ": " + t);
      }
    }
    assert.deepEqual(hits, []);
    assert.equal(RETIRED.codeCallers, 0);
  });
  it("unified resolver is the real HitResolver in tree", () => {
    const hr = read("apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/Core/HitResolver.cs");
    assert.match(hr, /class HitResolver/);
    assert.match(hr, /enum DefenseOutcome/);
    for (const o of ["Hit", "Blocked", "GuardBroken", "Parried",
      "Dodged", "OutOfRange"]) assert.match(hr, new RegExp(o));
  });
  it("outcome mapping + route: no third evaluator either flag state", () => {
    assert.equal(mapLegacyOutcome("PerfectGuarded"), "Parried");
    assert.equal(mapLegacyOutcome("Dodged"), "Dodged");
    assert.equal(mapLegacyOutcome("Invented"), null);
    for (const flagOn of [false, true]) {
      const r = defenseRoute({ flagOn });
      assert.match(r.resolver, /HitResolver/);
      assert.equal(r.retiredEvaluatorAvailable, false);
    }
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatUnifiedDefense, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.combat\.unifiedDefense': false/);
  });
});
