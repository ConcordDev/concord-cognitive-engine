import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { tunyaBestiary, sunderingBestiary }
  from "../../server/lib/concordia-bestiary-sundering-tunya.js";
import fs2 from "node:fs";
const bestiary = JSON.parse(read("content/world/tunya/bestiary.json"));
describe("SY-C27 Sundering + Tunya bestiary", () => {
  it("Tunya from real registry; redaction; prefix system kept", () => {
    assert.equal(bestiary.fauna.length, 33);
    const r = tunyaBestiary({ bestiary });
    assert.equal(r.counts.registryFauna, 33);
    assert.ok(r.counts.total >= 33);
    assert.ok(r.prefixSystem?.prefixes);
    assert.ok(r.entries.every((e) => !e.discovered && e.kind === null));
    const first = bestiary.fauna[0].id;
    const some = tunyaBestiary({ bestiary, discoveredIds: [first] });
    assert.equal(some.entries.find((e) => e.id === first).discovered, true);
    assert.equal(some.counts.discovered, 1);
    console.log("SY-C27 tunya total", r.counts.total,
      "origins", JSON.stringify([...new Set(
        bestiary.fauna.map((f) => f.origin))]));
  });
  it("Sundering honest empty with missing sources named", () => {
    assert.equal(fs2.existsSync(
      path.join(ROOT, "content/world/sundering")), false);
    const r = sunderingBestiary();
    assert.equal(r.honestEmpty, true);
    assert.equal(r.counts.total, 0);
    assert.equal(r.missingSources.length, 3);
    assert.match(r.editorPresentation, /proof-blocked-editor/);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PlayBestiarySunderingTunya, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.play\.bestiarySunderingTunya': false/);
  });
});
