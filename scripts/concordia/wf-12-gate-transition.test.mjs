import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createGateTransition, CANON_WORLD_IDS, GATE_STAGES }
  from "../../server/lib/concordia-gate-transition.js";
import fs2 from "node:fs";
describe("WF-12 gate transition + Sere waystone", () => {
  it("destination set matches the real canon meta.json files + hub", () => {
    const dirs = fs2.readdirSync(path.join(ROOT, "content/world"),
      { withFileTypes: true }).filter((d) => d.isDirectory())
      .map((d) => d.name)
      .filter((n) => fs2.existsSync(path.join(ROOT, "content/world", n, "meta.json")));
    const ids = dirs.map((n) => JSON.parse(
      read(`content/world/${n}/meta.json`)).world_id).sort();
    assert.deepEqual([...CANON_WORLD_IDS].filter((w) => w !== "concordia-hub").sort(), ids);
    assert.equal(CANON_WORLD_IDS.length, 10);
  });
  it("happy path walks stages in order; progress is stage fraction", () => {
    const t = createGateTransition();
    assert.equal(t.begin({ toWorld: "fantasy" }).ok, true);
    assert.equal(t.advance("load-world").reason, "stage-out-of-order");
    for (const s of GATE_STAGES.slice(1)) assert.equal(t.advance(s).ok, true);
    assert.equal(t.state, "arrived");
    assert.equal(t.progress().fraction, 1);
    assert.equal(t.progress().kind, "stage-progress");
  });
  it("Sere without attunement and unknown worlds are refused by name", () => {
    assert.equal(createGateTransition().begin({ toWorld: "sere" }).reason,
      "sere-waystone-unattuned");
    assert.equal(createGateTransition()
      .begin({ toWorld: "sere", waystoneAttuned: true }).ok, true);
    assert.equal(createGateTransition().begin({ toWorld: "atlantis" }).reason,
      "unknown-world");
    // legacy hub alias canonicalizes instead of failing
    const hub = createGateTransition().begin({ toWorld: "concordia" });
    assert.equal(hub.destination, "concordia-hub");
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ HubGateTransition, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.hub\.gateTransition': false/);
  });
});
