import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { buildRoadGraph, waypostRegistry, shortestRoute }
  from "../../server/lib/concordia-crown-roads.js";
const layout = JSON.parse(read("content/world/concordia-hub/city-layout.json"));
describe("WF-W11 Crown Roads + wayposts", () => {
  it("routes between real districts; time is a labelled estimate", () => {
    const g = buildRoadGraph(layout);
    assert.equal(g.nodes.length, 6);
    const r = shortestRoute(g, "concordia-hub:plaza", "concordia-hub:industrial");
    assert.equal(r.ok, true);
    assert.equal(r.path[0], "concordia-hub:plaza");
    assert.equal(r.path[r.path.length - 1], "concordia-hub:industrial");
    assert.ok(r.distanceM > 0);
    assert.equal(r.travelTime.kind, "estimate");
    assert.equal(r.travelTime.tuningPending, true);
    assert.ok(Math.abs(r.travelTime.seconds - r.distanceM / 5) < 1e-9);
    // route distance is at most the direct centroid distance x path sanity:
    // same-district route is zero, not invented
    const self = shortestRoute(g, "concordia-hub:plaza", "concordia-hub:plaza");
    assert.equal(self.distanceM, 0); assert.deepEqual(self.path, ["concordia-hub:plaza"]);
  });
  it("wayposts = 6 district centroids + 3 real landing pads", () => {
    const posts = waypostRegistry(layout);
    assert.equal(posts.length, 9);
    assert.equal(posts.filter((p) => p.kind === "landing-pad").length, 3);
    assert.ok(posts.some((p) => p.id === "waypost:landing-pad-riverside"));
  });
  it("unknown districts refused by name", () => {
    const g = buildRoadGraph(layout);
    assert.equal(shortestRoute(g, "nowhere", "concordia-hub:plaza").reason,
      "unknown-from-district");
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ HubCrownRoads, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.hub\.crownRoads': false/);
  });
});
