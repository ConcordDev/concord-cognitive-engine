import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { exchangeListing, exchangeListings }
  from "../../server/lib/concordia-concord-exchange.js";
import { MARKETPLACE_LENS_REGISTRY }
  from "../../server/lib/marketplace-lens-registry.js";
const lensIds = MARKETPLACE_LENS_REGISTRY.map((l) => l.id);
const tradeable = { id: "TEST-art", meta: { source: "concord original" } };
describe("CI-16 Concord Exchange + lens marketplace", () => {
  it("record-only listing on a real registry lens; moneyMoved 0", () => {
    assert.ok(lensIds.length > 0);
    const r = exchangeListing({ sellerId: "TEST-s", artifact: tradeable,
      lensId: lensIds[0], lensIds, priceCc: 10 });
    assert.equal(r.ok, true);
    assert.equal(r.listing.recordOnly, true);
    assert.equal(r.listing.moneyMoved, 0); assert.equal(r.listing.ccMoved, 0);
    assert.equal(r.listing.settlement, "disabled-money-off");
  });
  it("licence gate: Mixamo raw, Meshy blocked, unknown all refused", () => {
    for (const artifact of [
      { id: "a", meta: { source: "mixamo", file: "x.fbx" } },
      { id: "b", meta: { source: "meshy" } },
      { id: "c", meta: {} } ]) {
      const r = exchangeListing({ sellerId: "TEST-s", artifact, priceCc: 1 });
      assert.equal(r.ok, false, artifact.id);
      assert.equal(r.moneyMoved, 0);
    }
  });
  it("unknown lens + duplicate refused; batch counts reconcile", () => {
    assert.equal(exchangeListing({ sellerId: "s", artifact: tradeable,
      lensId: "no-such-lens", lensIds, priceCc: 1 }).ok, false);
    const input = { sellerId: "TEST-s", artifact: tradeable, priceCc: 5 };
    const out = exchangeListings([input, input]);
    assert.equal(out.counts.listings, 1); assert.equal(out.counts.refused, 1);
    assert.equal(out.ccMoved, 0);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ EconomyConcordExchange, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.economy\.concordExchange': false/);
  });
});
