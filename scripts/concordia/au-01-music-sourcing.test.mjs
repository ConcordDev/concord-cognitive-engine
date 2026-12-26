import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { musicSourcingRegistry, classifyMusicRow }
  from "../../server/lib/concordia-music-sourcing.js";
describe("AU-01 music sourcing", () => {
  it("existing rows classified honestly: coastal-loop is a race track, not music", () => {
    const track = JSON.parse(read(
      "content/world/concordia-hub/tracks/coastal-loop.json"));
    assert.ok(Array.isArray(track.checkpoints));
    const r = classifyMusicRow({ id: track.id, kind: "race-track" });
    assert.equal(r.classification, "not-music"); assert.equal(r.cleared, false);
  });
  it("licence validation: tradeable clears but stays Q20-held; blocked/unknown do not", () => {
    const out = musicSourcingRegistry([
      { id: "TEST-a", kind: "music", meta: { source: "cc0" } },
      { id: "TEST-b", kind: "music", meta: { source: "meshy" } },
      { id: "TEST-c", kind: "music", meta: {} } ]);
    assert.equal(out.counts.cleared, 1);
    assert.equal(out.gate.decided, false);
    assert.equal(out.downloads, 0); assert.equal(out.fakeScore, false);
    assert.ok(out.rows.every((r) => r.held === true && !r.downloaded));
  });
  it("empty registry honest-empty, no fake score", () => {
    const out = musicSourcingRegistry([]);
    assert.equal(out.empty, true); assert.match(out.emptyReason, /no score invented/);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AudioMusicSourcing, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.audio\.musicSourcing': false/);
  });
});
