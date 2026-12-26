
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
const MANIFEST = new Set(JSON.parse(read("docs/concordia/mixamo-clips-manifest.json"))
  .rows.map((r) => r.name.replace(/\.fbx$/i, "")));

// SY-C01 pin: unified combat target resolution — one shared pure
// logic (server/lib/concordia-combat-target.js) mirrored in C# for
// client prediction. Eligibility rejections named; scoring weights
// tuning-pending; deterministic tie-break. GATE-1 labelled: which
// systems consume this is the gate, the resolver itself is built.
// cf.combat.unifiedTarget default OFF.
import { resolveTarget } from "../../server/lib/concordia-combat-target.js";
const C = (id, over = {}) => ({ id, alive: true, hostile: true,
  distanceM: 5, angleDeg: 10, lineOfSight: true, ...over });
describe("SY-C01 unified combat target", () => {
  it("picks nearest-to-crosshair hostile; rejections named", () => {
    const r = resolveTarget({ selfId: "me", candidates: [
      C("far", { distanceM: 20, angleDeg: 5 }),
      C("near", { distanceM: 4, angleDeg: 20 }),
      C("dead", { alive: false }), C("me"),
      C("friend", { hostile: false }),
      C("wall", { lineOfSight: false }),
      C("behind", { angleDeg: 170 }),
      C("toofar", { distanceM: 999 }),
    ]});
    assert.equal(r.targetId, "near");
    const reasons = Object.fromEntries(r.rejected.map((x) => [x.id, x.reason]));
    assert.equal(reasons.dead, "dead"); assert.equal(reasons.me, "self");
    assert.equal(reasons.friend, "friendly");
    assert.equal(reasons.wall, "no-line-of-sight");
    assert.equal(reasons.behind, "outside-angle");
    assert.equal(reasons.toofar, "out-of-range");
    assert.equal(r.tuningPending, true);
    assert.match(r.gate, /GATE-1/);
  });
  it("sticky current target wins near-ties; friendly-fire opt-in; deterministic", () => {
    const cands = [C("a", { distanceM: 5, angleDeg: 10 }),
                   C("b", { distanceM: 5.2, angleDeg: 10 })];
    assert.equal(resolveTarget({ selfId: "me", candidates: cands }).targetId, "a");
    assert.equal(resolveTarget({ selfId: "me", candidates: cands,
      currentTargetId: "b" }).targetId, "b");
    assert.equal(resolveTarget({ selfId: "me", friendlyFire: true,
      candidates: [C("friend", { hostile: false })] }).targetId, "friend");
    const tie = [C("z", {}), C("y", {})];
    assert.equal(resolveTarget({ selfId: "me", candidates: tie }).targetId, "y");
    assert.equal(resolveTarget({ selfId: "me", candidates: [] }).targetId, null);
    assert.equal(resolveTarget({ selfId: "me", candidates: [C("x", { distanceM: NaN })] })
      .rejected[0].reason, "invalid-candidate");
  });
  it("C# mirror + flag default off both sides", () => {
    assert.match(read(path.join(U, "Scripts/Aura/UnifiedCombatTarget.cs")), /Score/);
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatUnifiedTarget, false \}/);
    assert.match(read(path.join(ROOT, "server/lib/unity-bridge.js")), /'cf\.combat\.unifiedTarget': false/);
  });
});
