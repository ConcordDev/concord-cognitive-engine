import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { runTwoClientScenario, TWO_CLIENT_LABELS } from "../../server/lib/concordia-two-client-test.js";
describe("MU-M10 two-client (local TEST harness)", () => {
  it("join/move-AOI/chat/party/combat-ack/resume all pass", () => {
    const r = runTwoClientScenario();
    console.log("MU-M10 steps", JSON.stringify(r.steps));
    assert.equal(r.ok, true);
    assert.equal(r.steps.length, 9);
    assert.ok(r.steps.every((s)=>s.pass));
  });
  it("Unity leg labelled proof-blocked-runner, scope local only", () => {
    assert.match(TWO_CLIENT_LABELS.unityClientLeg, /proof-blocked-runner/);
    assert.match(TWO_CLIENT_LABELS.scope, /never prod/);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ NetTwoClientTest, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.net\.twoClientTest': false/);
  });
});
