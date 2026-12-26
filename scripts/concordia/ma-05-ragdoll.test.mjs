import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { ragdollGate, deriveImpulse, createRagdollState }
  from "../../server/lib/concordia-ragdoll.js";
const adult = { adult_attested: true };
const on = { account: adult, matureFlagOn: true, ragdollFlagOn: true };
describe("MA-05 ragdolls", () => {
  it("safest default: every closed gate falls back to death-anim", () => {
    assert.equal(ragdollGate({}).presentation, "death-anim");
    assert.equal(ragdollGate({ ...on, account: {} }).allowed, false);
    assert.equal(ragdollGate({ ...on, matureFlagOn: false }).allowed, false);
    // eligible + flags on but gore stored default (Q11) = still off
    const g = ragdollGate(on);
    assert.equal(g.allowed, false); assert.match(g.reason, /q11/);
  });
  it("eligible + explicit gore setting allows ragdoll", () => {
    const g = ragdollGate({ ...on, stored: { gore: "reduced" } });
    assert.equal(g.allowed, true); assert.equal(g.presentation, "ragdoll");
    assert.equal(createRagdollState("e1", g).state.mode, "ragdoll");
    assert.equal(createRagdollState("e1", ragdollGate({})).state.mode,
      "death-anim");
  });
  it("impulse derivation normalizes, delta-v only with real mass", () => {
    const r = deriveImpulse({ impulse: 10, direction: {x:3,y:0,z:4} });
    assert.deepEqual(r.impulseVector, { x: 6, y: 0, z: 8 });
    assert.equal(r.deltaVelocity, null); assert.equal(r.massTuningPending, true);
    assert.equal(deriveImpulse({ impulse: 10, direction: {x:1,y:0,z:0},
      massKg: 2 }).deltaVelocity.x, 5);
    assert.equal(deriveImpulse({ impulse: -1, direction: {x:1,y:0,z:0} }).ok,
      false);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ MatureRagdolls, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.mature\.ragdolls': false/);
  });
});
