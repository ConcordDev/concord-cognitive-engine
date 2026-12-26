import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { deriveHostileId, isHostileId, serializeHostileRef, parseHostileRef }
  from "../../server/lib/concordia-hostile-id.js";
describe("SY-C20 stable hostile ids", () => {
  it("deterministic: same spawn identity -> same id; any part changes id", () => {
    const a = deriveHostileId({ worldId: "hub", spawnKey: "gate-3", archetype: "wolf" });
    const b = deriveHostileId({ worldId: "hub", spawnKey: "gate-3", archetype: "wolf" });
    assert.equal(a.ok, true); assert.equal(a.id, b.id);
    assert.ok(isHostileId(a.id));
    assert.notEqual(deriveHostileId({worldId:"hub",spawnKey:"gate-4",archetype:"wolf"}).id, a.id);
    assert.notEqual(deriveHostileId({worldId:"wilds",spawnKey:"gate-3",archetype:"wolf"}).id, a.id);
    assert.notEqual(deriveHostileId({worldId:"hub",spawnKey:"gate-3",archetype:"bear"}).id, a.id);
    // separator prevents boundary collisions ("ab"+"c" vs "a"+"bc")
    assert.notEqual(
      deriveHostileId({worldId:"ab",spawnKey:"c",archetype:"x"}).id,
      deriveHostileId({worldId:"a",spawnKey:"bc",archetype:"x"}).id);
  });
  it("refuses missing identity; persistence round-trips; tamper detected", () => {
    assert.equal(deriveHostileId({worldId:"hub",archetype:"wolf"}).reason,"missing-spawn-identity");
    assert.equal(deriveHostileId({worldId:"",spawnKey:"s",archetype:"wolf"}).ok,false);
    const ref = deriveHostileId({ worldId: "hub", spawnKey: "gate-3", archetype: "wolf" });
    const back = parseHostileRef(serializeHostileRef(ref));
    assert.equal(back.ok, true); assert.equal(back.id, ref.id);
    const tampered = JSON.parse(serializeHostileRef(ref));
    tampered.spawnKey = "gate-99";
    assert.equal(parseHostileRef(JSON.stringify(tampered)).reason, "id-mismatch");
    assert.equal(parseHostileRef("not json").reason, "invalid-json");
    assert.match(read("server/lib/concordia-hostile-id.js"), /proof-blocked-runner/);
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatStableHostileIds, false \}/);
    assert.match(read(path.join(ROOT,"server/lib/unity-bridge.js")), /'cf\.combat\.stableHostileIds': false/);
  });
});
