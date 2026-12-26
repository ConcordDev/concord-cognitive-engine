import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { cellOf, aoiCells, visiblePeers, aoiDiff } from "../../server/lib/concordia-aoi-interest.js";
const peers = [{userId:"near",x:10,z:10},{userId:"edge",x:100,z:0},
  {userId:"far",x:5000,z:5000},{userId:"self",x:0,z:0}];
describe("WF-09 AOI", () => {
  it("cell + 3x3 subscription deterministic", () => {
    assert.deepEqual(cellOf({x:65,z:-1},64), {cx:1,cz:-1});
    assert.equal(aoiCells({x:0,z:0},64).length, 9);
    assert.equal(cellOf(null), null);
  });
  it("flag off = legacy broadcast parity; on = AOI only", () => {
    const off = visiblePeers({observerId:"self",observerPos:{x:0,z:0},peers});
    assert.equal(off.mode, "legacy-broadcast");
    assert.deepEqual(off.visible, ["edge","far","near"]);
    const on = visiblePeers({observerId:"self",observerPos:{x:0,z:0},peers,enabled:true});
    assert.deepEqual(on.visible, ["edge","near"]); // far cell excluded
  });
  it("enter/leave diffs sorted + deterministic", () => {
    assert.deepEqual(aoiDiff(["a","b"],["b","c"]),
      {entered:["c"],left:["a"],stayed:["b"]});
    assert.deepEqual(aoiDiff([],[]), {entered:[],left:[],stayed:[]});
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ NetAoiInterest, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.net\.aoiInterest': false/);
  });
});
