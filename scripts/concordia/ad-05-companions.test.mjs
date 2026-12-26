import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createCompanionStore, LOYALTY_TUNING }
  from "../../server/lib/concordia-companions.js";
import { compileCompanionRegistry }
  from "../../server/lib/concordia-companions-content.js";
import { createSocialSafetyStore }
  from "../../server/lib/concordia-social-safety.js";
const TEST_REGISTRY = compileCompanionRegistry({ npcs: [
  { id: "TEST-companion", name: "TEST", companion: true }] });
describe("AD-05 companions", () => {
  it("real CP-11 registry empty: recruit honestly refused", () => {
    const s = createCompanionStore();
    assert.equal(s.registryHonestEmpty(), true);
    const r = s.recruit({ userId: "u1", companionId: "anyone" });
    assert.equal(r.ok, false);
    assert.match(r.note, /honest-empty/);
  });
  it("TEST registry: recruit/follow/stay/dismiss state machine", () => {
    const s = createCompanionStore({ registry: TEST_REGISTRY });
    assert.equal(s.recruit({ userId: "u1",
      companionId: "TEST-companion" }).state.mode, "follow");
    assert.equal(s.recruit({ userId: "u1",
      companionId: "TEST-companion" }).reason,
      "already-has-companion");
    assert.equal(s.command({ userId: "u1", command: "stay" })
      .state.mode, "stay");
    assert.equal(s.command({ userId: "u1", command: "dance" }).reason,
      "unknown-command");
    const d = s.dialogue({ userId: "u1", quest: { id: "q1",
      title: "TEST quest", description: "TEST line" } });
    assert.equal(d.ok, true);
    assert.equal(d.panel.lines.length, 2);
    assert.equal(s.command({ userId: "u1", command: "dismiss" })
      .dismissed, "TEST-companion");
    assert.equal(s.stateFor("u1"), null);
  });
  it("loyalty is event-record only, score tuning-pending", () => {
    const s = createCompanionStore({ registry: TEST_REGISTRY });
    s.recruit({ userId: "u1", companionId: "TEST-companion" });
    const r = s.recordLoyaltyEvent({ userId: "u1",
      kind: "TEST-shared-victory", nowMs: 5 });
    assert.equal(r.loyalty.score, null);
    assert.equal(r.loyalty.tuningPending, true);
    assert.equal(r.loyalty.eventsRecorded, 1);
    assert.equal(LOYALTY_TUNING.score, null);
  });
  it("block/mute respected: recruit refused, dialogue suppressed", () => {
    const safety = createSocialSafetyStore();
    safety.block({ userId: "u1", targetId: "TEST-companion" });
    const s = createCompanionStore({ registry: TEST_REGISTRY, safety });
    assert.equal(s.recruit({ userId: "u1",
      companionId: "TEST-companion" }).reason,
      "companion-blocked-by-player");
    const safety2 = createSocialSafetyStore();
    const s2 = createCompanionStore(
      { registry: TEST_REGISTRY, safety: safety2 });
    s2.recruit({ userId: "u1", companionId: "TEST-companion" });
    safety2.mute({ userId: "u1", targetId: "TEST-companion" });
    assert.equal(s2.dialogue({ userId: "u1",
      quest: { id: "q1", title: "t" } }).reason,
      "companion-muted-by-player");
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PlayCompanions, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.play\.companions': false/);
  });
});
