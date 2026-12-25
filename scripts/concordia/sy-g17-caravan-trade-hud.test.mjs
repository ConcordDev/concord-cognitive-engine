import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { caravanState, caravanTradeSummary, caravanHud }
  from "../../server/lib/concordia-caravan-trade-hud.js";
import { buildRoadGraph } from "../../server/lib/concordia-crown-roads.js";
const layout = JSON.parse(read(
  "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/"
  + "Concordia/Canon/concordia-hub/city-layout.json"));
describe("SY-G17 caravan trade HUD", () => {
  it("route/state over real Crown Roads graph + layout", () => {
    const graph = buildRoadGraph(layout);
    assert.ok(graph.nodes.length >= 2);
    const [a, b] = [graph.nodes[0].id, graph.nodes[graph.nodes.length - 1].id];
    const s = caravanState(layout, { fromId: a, toId: b, progress: 0.5 });
    assert.equal(s.ok, true);
    assert.equal(s.state, "en-route");
    assert.ok(s.position && Number.isFinite(s.position.x));
    assert.match(s.positionKind, /derived/);
    assert.equal(s.etaKind, "estimate");
    assert.equal(caravanState(layout, { fromId: a, toId: b,
      progress: 1 }).state, "arrived");
    assert.equal(caravanState(layout, { fromId: "nope", toId: b }).ok, false);
    console.log("SY-G17 route", a, "->", b, s.path.join(">"),
      Math.round(s.distanceM) + "m");
  });
  it("trade summary Sparks-only; unpriced named; CC refused", () => {
    const t = caravanTradeSummary([
      { itemId: "iron", quantity: 3, priceSparks: 10 },
      { itemId: "mystery", quantity: 1 },
      { itemId: "gem", quantity: 1, priceSparks: 5, currency: "concord_coin" }]);
    assert.equal(t.totalSparks, 30);
    assert.deepEqual(t.unpriced, ["mystery"]);
    assert.equal(t.refused.length, 1); assert.equal(t.ccMoved, 0);
    assert.equal(caravanTradeSummary([]).empty, true);
    const hud = caravanHud(layout, { fromId: buildRoadGraph(layout).nodes[0].id,
      toId: buildRoadGraph(layout).nodes[0].id, cargo: [] });
    assert.equal(hud.ok, true); assert.equal(hud.trade.empty, true);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ HudCaravanTrade, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.hud\.caravanTrade': false/);
  });
});
