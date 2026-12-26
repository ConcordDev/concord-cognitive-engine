// P0-26 diff judge: empty only when everything matches; every
// section's drift is named. TEST snapshots, no server.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { diffSnapshots, fetchServerSnapshot } from "../scripts/concordia-roundtrip-diff.mjs";

const base = () => ({
  label: "TEST",
  worldId: "sundering",
  position: { x: 120.5, y: 3, z: -44.25 },
  wallet: { sparks: 1234, concordiaCredits: 7 },
  inventoryItemIds: ["sword-1", "rope", "crafted-bow"],
  equippedBySlot: { weapon: "sword-1" },
  activeQuestIds: ["q1"],
  standingTier: "liked",
  craftedItemIds: ["crafted-bow"],
});

describe("concordia-roundtrip-diff (P0-26)", () => {
  it("identical snapshots and ±2m position drift diff empty", () => {
    assert.deepEqual(diffSnapshots(base(), base()), []);
    const moved = base(); moved.position = { x: 121.5, y: 3, z: -43.25 }; // ~1.41m
    assert.deepEqual(diffSnapshots(base(), moved), []);
  });

  it("every section drift is named, none silently passes", () => {
    const cases = [
      [(a) => { a.worldId = "concordia-hub"; }, /world:/],
      [(a) => { a.position = { x: 200, y: 3, z: -44 }; }, /position: moved/],
      [(a) => { a.wallet.sparks = 0; }, /wallet:/],
      [(a) => { a.inventoryItemIds = ["sword-1"]; }, /inventory: lost \[crafted-bow, rope\]/],
      [(a) => { a.inventoryItemIds.push("duped"); }, /inventory: .*gained \[duped\]/],
      [(a) => { a.equippedBySlot = {}; }, /equipped\.weapon:/],
      [(a) => { a.activeQuestIds = []; }, /quests: lost \[q1\]/],
      [(a) => { a.standingTier = "neutral"; }, /standing:/],
      [(a) => { a.inventoryItemIds = a.inventoryItemIds.filter((i) => i !== "crafted-bow"); },
        /crafted: crafted-bow lost/],
    ];
    for (const [mutate, pattern] of cases) {
      const after = base(); mutate(after);
      const diffs = diffSnapshots(base(), after);
      assert.ok(diffs.some((d) => pattern.test(d)), `${pattern} in ${JSON.stringify(diffs)}`);
    }
    assert.ok(diffSnapshots(null, base()).length > 0);
    assert.ok(diffSnapshots(base(), null).length > 0);
  });

  it("fetchServerSnapshot maps verified endpoint shapes (stub fetch, TEST)", async () => {
    const bodies = {
      "/api/world/balances": { ok: true, sparks: 5, concordiaCredits: 1 },
      "/api/world/sim/inventory/u1": { ok: true, inventory: { items: [{ id: "a" }], equipped: { weapon: "a" } } },
      "/api/worlds/sundering/quests/active": { ok: true, quests: [{ id: "q9" }] },
      "/api/worlds/sundering/reputation": { ok: true, tier: "beloved", sample_size: 2 },
    };
    const fetchImpl = async (url) => ({
      ok: true, status: 200, json: async () => bodies[new URL(url).pathname],
    });
    const snap = await fetchServerSnapshot("http://127.0.0.1:5050",
      { token: "TEST", worldId: "sundering", userId: "u1", fetchImpl });
    assert.deepEqual(snap.wallet, { sparks: 5, concordiaCredits: 1 });
    assert.deepEqual(snap.inventoryItemIds, ["a"]);
    assert.deepEqual(snap.activeQuestIds, ["q9"]);
    assert.equal(snap.standingTier, "beloved");
  });
});
