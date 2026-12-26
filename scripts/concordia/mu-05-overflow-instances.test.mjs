import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { assignCellInstance, presenceKey, OVERFLOW_TUNING } from "../../server/lib/concordia-overflow-instances.js";
describe("MU-05 overflow instances", () => {
  it("flag off / under capacity = primary legacy", () => {
    assert.equal(assignCellInstance({cellKey:"1,2",userId:"a",population:9999}).instanceId,"1,2#0");
    assert.equal(assignCellInstance({cellKey:"1,2",userId:"a",population:5,enabled:true}).overflow,false);
  });
  it("overflow deterministic: same user, same instance on resume", () => {
    const a = assignCellInstance({cellKey:"1,2",userId:"user-42",population:350,enabled:true});
    const b = assignCellInstance({cellKey:"1,2",userId:"user-42",population:350,enabled:true});
    assert.equal(a.instanceId, b.instanceId);
    assert.equal(a.overflow, true);
    assert.match(a.instanceId, /^1,2#[123]$/);
    assert.equal(presenceKey(a), a.instanceId);
    assert.equal(OVERFLOW_TUNING.tuningPending, true);
  });
  it("party kept together on leader instance", () => {
    const r = assignCellInstance({cellKey:"1,2",userId:"member",
      population:999,enabled:true,partyInstance:"1,2#2"});
    assert.equal(r.instanceId,"1,2#2"); assert.equal(r.mode,"party-together");
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ NetOverflowInstances, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.net\.overflowInstances': false/);
  });
});
