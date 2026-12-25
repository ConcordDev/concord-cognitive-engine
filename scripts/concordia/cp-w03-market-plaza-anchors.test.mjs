import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createAnchorRegistry, districtAnchors }
  from "../../server/lib/concordia-market-plaza-anchors.js";
const layout = JSON.parse(read("content/world/concordia-hub/city-layout.json"));
describe("CP-W03 market + plaza anchors", () => {
  it("15 anchors from real market(6)+plaza(9) buildings; capacity honest", () => {
    const reg = createAnchorRegistry(layout);
    assert.deepEqual(reg.capacity(), { anchors: 15, occupied: 0, free: 15,
      basis: "real market+plaza buildings in city-layout.json" });
    // real CI-03 vendor ids exist in the shop route of record
    const shops = read("server/routes/npc-shop.js");
    for (const v of ["merchant_01", "smith_01", "mystic_01"])
      assert.ok(shops.includes(`"${v}"`), v);
    const market = districtAnchors(layout, ["concordia-hub:market"]);
    assert.equal(market.length, 6);
    assert.ok(market.some((a) => a.buildingId === "service-market"));
  });
  it("assignment is record-only; double-booking refused", () => {
    const reg = createAnchorRegistry(layout);
    const a = reg.assign({ anchorId: "anchor:service-market",
      occupantId: "merchant_01", kind: "stall" });
    assert.equal(a.ok, true);
    assert.equal(a.record.moneyMoved, 0);
    assert.equal(a.record.recordOnly, true);
    assert.equal(reg.assign({ anchorId: "anchor:service-market",
      occupantId: "smith_01", kind: "stall" }).reason, "anchor-occupied");
    assert.equal(reg.assign({ anchorId: "anchor:nope",
      occupantId: "x", kind: "stall" }).reason, "unknown-anchor");
    assert.equal(reg.capacity().free, 14);
    assert.equal(reg.release("anchor:service-market").released, true);
    assert.equal(reg.capacity().free, 15);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ HubMarketPlaza, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.hub\.marketPlaza': false/);
  });
});
