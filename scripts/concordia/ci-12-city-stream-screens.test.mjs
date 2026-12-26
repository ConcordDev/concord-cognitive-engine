import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { cityStreamScreens, streamScreenDescriptor }
  from "../../server/lib/concordia-city-stream-screens.js";
describe("CI-12 city stream screens", () => {
  it("substrate real: city-streaming exports exist", () => {
    const src = read("server/lib/city-streaming.js");
    assert.match(src, /export function listActiveStreams/);
    assert.match(src, /export function startStream/);
  });
  it("descriptor from real record shape; viewer count null when absent, never faked", () => {
    const out = cityStreamScreens({ cityId: "TEST-city", streams: [
      { streamId: "TEST-s1", cityId: "TEST-city", title: "TEST",
        creatorId: "TEST-u" },
      { streamId: "TEST-s2", cityId: "TEST-city", viewerCount: 7 },
      { streamId: "TEST-s3", cityId: "other-city" },
      { streamId: "TEST-s4", cityId: "TEST-city", endedAt: 123 } ] });
    assert.equal(out.state, "live");
    assert.equal(out.screens.length, 2);
    assert.equal(out.screens[0].viewerCount, null);
    assert.equal(out.screens[1].viewerCount, 7);
    assert.equal(out.refused.length, 1);
  });
  it("no streams = honest idle; malformed refused", () => {
    const out = cityStreamScreens({ cityId: "TEST-city", streams: [] });
    assert.equal(out.state, "idle-not-configured");
    assert.match(out.emptyReason, /no fake broadcast/);
    assert.equal(streamScreenDescriptor({}).ok, false);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CityStreamScreens, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.city\.streamScreens': false/);
  });
});
