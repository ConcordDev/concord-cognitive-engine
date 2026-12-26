import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createPackRegistry, validatePackManifest,
  modulePacksFromListing, GAMEPLAY_CORE_MODULES }
  from "../../server/lib/concordia-content-packs.js";
const GC = "apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/GameplayCore";
describe("SY-01 content packs", () => {
  it("module list matches real GameplayCore dirs in tree", () => {
    const dirs = fs.readdirSync(path.join(ROOT, GC))
      .filter((d) => fs.statSync(path.join(ROOT, GC, d)).isDirectory());
    const packs = modulePacksFromListing(dirs);
    assert.equal(packs.length, GAMEPLAY_CORE_MODULES.length);
    for (const p of packs) assert.equal(p.present, true, p.module);
    const absent = modulePacksFromListing([]);
    assert.match(absent[0].missingReason, /honest-missing/);
  });
  it("manifest validation: shape, traversal, missing files named", () => {
    const exists = (f) => f === "a.cs";
    assert.equal(validatePackManifest({ id: "gameplaycore/combat",
      version: 1, files: ["a.cs"] }, { exists }).ok, true);
    assert.match(validatePackManifest({ id: "x", version: 1,
      files: ["gone.cs"] }, { exists }).errors.join(), /missing-file:gone/);
    assert.match(validatePackManifest({ id: "x", version: 1,
      files: ["../etc/passwd"] }, { exists: () => true }).errors.join(),
      /invalid-file-path/);
    assert.equal(validatePackManifest({ id: "x", version: 0,
      files: ["a.cs"] }, { exists }).ok, false);
  });
  it("registry: duplicate refused, unregistered load honest missing", () => {
    const reg = createPackRegistry({ exists: () => true });
    const m = { id: "content/world/tunya", version: 1,
      files: ["content/world/tunya/npcs.json"] };
    assert.equal(reg.register(m).ok, true);
    assert.match(reg.register(m).reason, /duplicate-pack-id/);
    assert.equal(reg.load("content/world/tunya").ok, true);
    const miss = reg.load("content/world/atlantis");
    assert.equal(miss.ok, false); assert.equal(miss.honestMissing, true);
    // real tunya data file the manifest above names actually exists
    assert.ok(fs.existsSync(path.join(ROOT, m.files[0])));
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CoreContentPacks, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.core\.contentPacks': false/);
  });
});
