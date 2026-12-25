import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { classifyRetry, admitOffline, ENDPOINT_INVENTORY, REST_TUNING }
  from "../../server/lib/concordia-rest-retry.js";
describe("SY-G05 REST helper online re-check", () => {
  it("endpoint inventory matches real route files", () => {
    assert.ok(ENDPOINT_INVENTORY.length >= 8);
    for (const e of ENDPOINT_INVENTORY)
      assert.ok(read(e.routeFile).includes(e.routeNeedle),
        `${e.method} ${e.path} not in ${e.routeFile}`);
    // ConcordRest honest offline shape is the substrate, pinned:
    assert.match(read(path.join(U, "Scripts/Aura/Net/ConcordRest.cs")), /no_gateway/);
  });
  it("retry matrix: offline/bad-path/4xx never, transient backs off, POST needs key", () => {
    assert.equal(classifyRetry({ ok: true, status: 200 }).retry, false);
    const off = classifyRetry({ ok: false, status: 0, reason: "no_gateway" });
    assert.deepEqual([off.retry, off.offline], [false, true]);
    assert.equal(classifyRetry({ ok: false, status: 0, reason: "bad_path" }).retry, false);
    assert.equal(classifyRetry({ ok: false, status: 404, reason: "http_404" }).retry, false);
    const t1 = classifyRetry({ ok: false, status: 0, reason: "unreachable" }, { attempt: 1 });
    assert.deepEqual([t1.retry, t1.delayMs], [true, REST_TUNING.baseDelayMs]);
    const t2 = classifyRetry({ ok: false, status: 503 }, { attempt: 2 });
    assert.deepEqual([t2.retry, t2.delayMs], [true, REST_TUNING.baseDelayMs * 2]);
    assert.equal(classifyRetry({ ok: false, status: 503 },
      { attempt: REST_TUNING.maxAttempts }).reason, "attempts-exhausted");
    assert.equal(classifyRetry({ ok: false, status: 0, reason: "timeout" },
      { method: "POST" }).reason, "non-idempotent-no-key");
    assert.equal(classifyRetry({ ok: false, status: 0, reason: "timeout" },
      { method: "POST", idempotencyKey: "TEST-k1" }).retry, true);
    assert.equal(REST_TUNING.tuningPending, true);
  });
  it("offline admission refuses non-idempotent by name", () => {
    assert.equal(admitOffline({ method: "GET", path: "/api/world/balances" }).queued, true);
    assert.equal(admitOffline({ method: "POST", path: "/api/npc-shop/x/buy" }).reason,
      "offline-not-queued-non-idempotent");
    assert.equal(admitOffline({ method: "POST", path: "//evil" }).reason, "bad_path");
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ NetRestRetry, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.net\.restRetry': false/);
  });
});
