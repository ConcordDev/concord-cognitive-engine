import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { buildScatter, INSTANCE_LAYOUT }
  from "../../server/lib/concordia-scatter-instancing.js";
const manifest = JSON.parse(read(
  "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json"));
const organic = manifest.rows.filter((r) => r.family === "models/organic");
describe("WF-07 GPU-instanced scatter (headless)", () => {
  it("flora-only scatter from CP-06 table; buffer layout packs exactly; deterministic", () => {
    const out = buildScatter(organic);
    assert.equal(out.counts.organicRows, 125);
    assert.equal(out.counts.ruled + out.counts.reasonedOut, 125);
    assert.ok(out.counts.floraRows > 0);
    assert.equal(out.counts.instances, out.counts.floraRows * 16);
    assert.equal(out.buffer.length,
      out.counts.instances * INSTANCE_LAYOUT.strideFloats);
    assert.equal(out.counts.bufferBytes,
      out.counts.instances * INSTANCE_LAYOUT.strideBytes);
    for (const inst of out.instances) {
      assert.ok(out.species.includes(inst.stem));
      assert.notEqual(inst.license_class, "blocked_pending");
      assert.ok(!/^(mon|faun)_/.test(inst.stem));
    }
    const again = buildScatter(organic);
    assert.deepEqual([...again.buffer], [...out.buffer]);
    assert.match(out.densityNote, /tuning-pending/);
    assert.equal(out.render, "proof-blocked-editor");
  });
  it("empty input honest empty buffer", () => {
    const out = buildScatter([]);
    assert.equal(out.counts.instances, 0); assert.equal(out.buffer.length, 0);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ WorldScatterInstancing, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.world\.scatterInstancing': false/);
  });
});
