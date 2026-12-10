// GB-1727 item 2 — the localDTU cap must hold at every enforcement point.
// Behavioural tests run against the lib; wiring tests follow the ratchet
// guard idiom (a helper nobody calls is not a fix).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { LOCAL_DTU_CAP, capMapEntries, pruneUserUniverseLocalDTUs } from "../lib/user-universe-cap.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const serverJs = readFileSync(path.join(ROOT, "server.js"), "utf8");

function filledMap(n) {
  const m = new Map();
  for (let i = 0; i < n; i++) m.set(`dtu_${i}`, { id: `dtu_${i}` });
  return m;
}

describe("capMapEntries", () => {
  it("evicts oldest-inserted entries down to the cap, keeping the newest", () => {
    const m = filledMap(LOCAL_DTU_CAP + 250);
    const pruned = capMapEntries(m);
    assert.equal(pruned, 250);
    assert.equal(m.size, LOCAL_DTU_CAP);
    assert.equal(m.has("dtu_0"), false);
    assert.equal(m.has("dtu_249"), false);
    assert.equal(m.has("dtu_250"), true);
    assert.equal(m.has(`dtu_${LOCAL_DTU_CAP + 249}`), true);
  });

  it("is a no-op at or under the cap", () => {
    const m = filledMap(10);
    assert.equal(capMapEntries(m), 0);
    assert.equal(m.size, 10);
  });

  it("honours an explicit smaller cap (the test-account shape)", () => {
    const m = filledMap(33896);
    assert.equal(capMapEntries(m, 1000), 32896);
    assert.equal(m.size, 1000);
  });
});

describe("pruneUserUniverseLocalDTUs", () => {
  it("caps the map and re-syncs stats.localDTUCount", () => {
    const universe = { localDTUs: filledMap(1500), stats: { localDTUCount: 1500 } };
    const pruned = pruneUserUniverseLocalDTUs(universe);
    assert.equal(pruned, 500);
    assert.equal(universe.localDTUs.size, LOCAL_DTU_CAP);
    assert.equal(universe.stats.localDTUCount, LOCAL_DTU_CAP);
  });
});

describe("server.js wiring", () => {
  it("imports the cap helpers", () => {
    assert.match(serverJs, /from "\.\/lib\/user-universe-cap\.js"/);
  });

  it("prunes every universe inside _serializeState, before the snapshot literal", () => {
    const ser = serverJs.indexOf("function _serializeState()");
    const prune = serverJs.indexOf("pruneUserUniverseLocalDTUs(u)", ser);
    const literal = serverJs.indexOf("userUniverses: Array.from(STATE.userUniverses.entries())", ser);
    assert.ok(ser >= 0 && prune > ser, "serialize prune call present");
    assert.ok(literal > prune, "prune runs before userUniverses is serialized");
  });

  it("prunes on the create path (addDTUToUserUniverse)", () => {
    const fn = serverJs.indexOf("function addDTUToUserUniverse(userId, dtu)");
    const call = serverJs.indexOf("pruneUserUniverseLocalDTUs(universe)", fn);
    assert.ok(fn >= 0 && call > fn, "create-path prune call present");
  });

  it("caps hydration of an oversized snapshot universe", () => {
    const hyd = serverJs.indexOf("v4: User Universes hydration");
    const call = serverJs.indexOf("pruneUserUniverseLocalDTUs(STATE.userUniverses.get(u.userId))", hyd);
    assert.ok(hyd >= 0 && call > hyd, "hydration prune call present");
  });
});
