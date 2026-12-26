import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { deriveRemotePlayer, deriveRemotePlayers } from "../../server/lib/concordia-remote-players.js";
const samples = [{x:0,y:0,z:0,atMs:0},{x:10,y:2,z:0,atMs:1000}];
describe("MU-M02 remote players", () => {
  it("interpolates between real samples; no extrapolation", () => {
    const mid = deriveRemotePlayer({userId:"a",samples,nowMs:500});
    assert.deepEqual(mid.pos, {x:5,y:1,z:0}); assert.equal(mid.mode,"interpolated");
    const past = deriveRemotePlayer({userId:"a",samples,nowMs:1500});
    assert.deepEqual(past.pos, {x:10,y:2,z:0});
    assert.match(past.mode, /no-extrapolation/);
  });
  it("no samples = absent (never origin); stale expires", () => {
    assert.equal(deriveRemotePlayer({userId:"ghost",samples:[],nowMs:0}).present,false);
    assert.equal(deriveRemotePlayer({userId:"a",samples,nowMs:99999}).reason,"stale-expired");
  });
  it("multi-stream derivation sorted, honest absence kept", () => {
    const r = deriveRemotePlayers({streams:{b:samples,a:[]},nowMs:500});
    assert.deepEqual(r.map((p)=>[p.userId,p.present]), [["a",false],["b",true]]);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ NetRemotePlayers, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.net\.remotePlayers': false/);
  });
});
