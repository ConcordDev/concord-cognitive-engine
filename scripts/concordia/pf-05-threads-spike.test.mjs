import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { threadHeaders, detectThreads, COOP_COEP_HEADERS, DEPLOY_GATE }
  from "../../server/lib/concordia-threads-spike.js";
describe("PF-05 threads spike (COOP/COEP)", () => {
  it("flag off = no headers (legacy unchanged); on = exact COOP/COEP pair", () => {
    assert.deepEqual(threadHeaders(), {});
    assert.deepEqual(threadHeaders({ enabled: false }), {});
    assert.deepEqual(threadHeaders({ enabled: true }), {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp" });
    assert.equal(Object.isFrozen(COOP_COEP_HEADERS), true);
  });
  it("detection falls back single-thread with named reason", () => {
    assert.equal(detectThreads({}).mode, "single-thread-fallback");
    assert.match(detectThreads({}).reason, /not cross-origin isolated/);
    assert.match(detectThreads({ crossOriginIsolated: true }).reason,
      /SharedArrayBuffer unavailable/);
    const ok = detectThreads({ crossOriginIsolated: true,
      SharedArrayBuffer: function TEST() {} }); // TEST fake env
    assert.equal(ok.threads, true); assert.equal(ok.mode, "multithreaded");
  });
  it("deploy wiring is gated and named, not silently shipped", () => {
    assert.equal(DEPLOY_GATE.wiredIntoServer, false);
    assert.match(DEPLOY_GATE.note, /deploy decision/);
    // server/server.js does not emit COEP in this slice
    assert.ok(!read("server/server.js").includes("Cross-Origin-Embedder-Policy"));
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PerfThreadsSpike, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.perf\.threadsSpike': false/);
  });
});
